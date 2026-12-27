import { test, expect } from "./test";
import type { Page } from "@playwright/test";
import {
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  noteContentBase64,
  resolveEnvFile,
  signInAs,
  stackConfig,
  waitForSavedNoteText,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import {
  startFakeAssistantUpstream,
  type FakeAssistantUpstream,
} from "../src/api-calls/testing/fakeAssistantUpstream";
import {
  detectComposeProject,
  readEnvFile,
  recreateFunctionsContainer,
  waitForFunctionsReady,
  type ComposeTarget,
} from "../src/api-calls/testing/liveFunctions";

/**
 * GM assistant auto-apply over the other world kinds (#422, spec #251):
 * with the GM's approval mode on auto-apply, a proposed location, lore
 * entry and note each land in the campaign without a click, their cards
 * say "Applied automatically", and they still do after a reload. An edit
 * behaves the same way: an NPC edit and a note edit apply themselves, and
 * the note's body goes through the note server session, so the same note
 * open in a second page shows the change and keeps it.
 *
 * The fake OpenAI-compatible server stands in for the model (the same
 * pattern as the other gm-assistant specs): the spec points the stack's
 * functions container at it over host.docker.internal, then restores the
 * pristine config, so the run never touches a real provider. Nothing here
 * may skip: setup throws without a running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4037);
const TEST_API_KEY = "sk-e2e-gm-assistant-auto-apply-items-key-001";
const stamp = Date.now();
const campaignName = `E2E Assistant Auto Items ${stamp}`;
const locationName = `E2E Auto Kee ${stamp}`;
const locationDescription = `E2E auto description ${stamp} a drowned keep in the mere`;
const loreName = `E2E Auto Drowning ${stamp}`;
const loreText = `E2E auto lore text ${stamp} the keep sank in a single night`;
const newNoteTitle = `E2E Auto Secrets ${stamp}`;
const newNoteBody = `E2E auto note body ${stamp} the keeper lied about the tide`;
const npcName = `E2E Auto Edit Elder ${stamp}`;
const npcVoice = `E2E auto voice ${stamp} speaks in short, clipped sentences`;
const newNpcVoice = `E2E auto voice ${stamp} now speaks in long, unhurried sentences`;
const editedNoteTitle = `E2E Auto Edited Secrets ${stamp}`;
const oldNoteBody = `E2E old auto note body ${stamp} the harbourmaster knows more`;
const editedNoteBody = `E2E new auto note body ${stamp} the harbourmaster knows far more`;

test.describe("gm assistant auto-apply over locations, lore, notes and edits", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let gm: E2EPerson;
  let people: E2EPerson[] = [];
  let campaignId: string;
  let worldId: string;
  /** The note the second test edits, seeded with a body a second page can show. */
  let editedNoteId: string;

  test.beforeAll(async () => {
    config = stackConfig();
    functionsBase = `${config.url.replace(/\/+$/, "")}/functions/v1`;
    const envFile = resolveEnvFile(process.env.ENV_FILE ?? ".env.live");
    const vars = readEnvFile(envFile);
    if ((vars.GM_ASSISTANT_ENDPOINT ?? "").trim() !== "") {
      throw new Error(
        "e2e: GM_ASSISTANT_ENDPOINT must be blank in the copy env file so the panel starts from the pristine stack"
      );
    }
    gm = await createPerson(config, "e2e-assistant-auto-items-gm");
    people = [gm];
    campaignId = await createCampaignAs(gm, campaignName, "co-op");

    // The world the campaign links, which an auto-applied location and
    // lore entry are created in through the GM's own session, and the NPC
    // an auto-applied edit names.
    worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: "E2E Assistant Auto Items world",
      owner_ids: [gm.userId],
    });
    if (worldError) {
      throw new Error(`e2e: could not create world: ${worldError.message}`);
    }
    const { error: linkError } = await gm.client
      .from("campaigns")
      .update({ world_id: worldId })
      .eq("id", campaignId);
    if (linkError) {
      throw new Error(`e2e: could not link world: ${linkError.message}`);
    }
    const { error: npcError } = await gm.client.from("world_npcs").insert({
      id: crypto.randomUUID(),
      world_id: worldId,
      name: npcName,
      voice: npcVoice,
    });
    if (npcError) {
      throw new Error(`e2e: could not create NPC: ${npcError.message}`);
    }

    // The campaign note the second test edits, with its saved copy seeded
    // so the second page's editor has a body to show before the apply.
    editedNoteId = crypto.randomUUID();
    const { error: noteError } = await gm.client.from("campaign_notes").insert({
      id: editedNoteId,
      campaign_id: campaignId,
      title: editedNoteTitle,
      shared: false,
      sort_order: 1,
    });
    if (noteError) {
      throw new Error(`e2e: could not create note: ${noteError.message}`);
    }
    const { error: contentsError } = await gm.client
      .from("campaign_note_contents")
      .insert([{ note_id: editedNoteId, content: noteContentBase64(oldNoteBody) }]);
    if (contentsError) {
      throw new Error(
        `e2e: could not seed note contents: ${contentsError.message}`
      );
    }

    target = detectComposeProject(envFile);
    fake = await startFakeAssistantUpstream(FAKE_PORT);
    recreateFunctionsContainer(target, {
      GM_ASSISTANT_ENDPOINT: fake.containerUrl,
      GM_ASSISTANT_API_KEY: TEST_API_KEY,
      GM_ASSISTANT_ALLOWED_MODELS: "",
    });
    await waitForFunctionsReady(functionsBase);
    configured = true;
  });

  test.afterAll(async () => {
    try {
      if (target && configured) {
        recreateFunctionsContainer(target, {});
        await waitForFunctionsReady(functionsBase).catch(() => undefined);
      }
    } finally {
      await fake?.close().catch(() => undefined);
      fake = null;
      if (campaignId) {
        await deleteCampaignAsAdmin(config, campaignId).catch(() => undefined);
      }
      if (worldId) {
        await gm.client
          .from("worlds")
          .delete()
          .eq("id", worldId)
          .then(() => undefined, () => undefined);
      }
      await Promise.all(
        people.map((person) =>
          deletePerson(config, person.userId).catch(() => undefined)
        )
      );
      people = [];
    }
  });

  /** Opens the assistant panel on the campaign. */
  async function openPanel(page: Page) {
    await signInAs(page, config, gm, campaignUrl(campaignId));
    await expect(
      page.getByRole("button", { name: "Assistant", exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Assistant", exact: true }).click();
    await expect(page.getByText("GM assistant")).toBeVisible();
  }

  /** Sets the GM's approval mode to auto-apply on the options screen. */
  async function setAutoApply(page: Page) {
    await openPanel(page);
    await page.getByRole("tab", { name: "Options" }).click();
    await page.getByRole("radio", { name: "Auto-apply" }).click();
    // Wait until the mode lands on the GM's own settings row, so the
    // reply that follows is marked by a server that can read it.
    await expect
      .poll(
        async () => {
          const { data, error } = await gm.client
            .from("assistant_settings")
            .select("approval_mode")
            .eq("campaign_id", campaignId);
          if (error) throw error;
          return ((data ?? [])[0] as { approval_mode?: string } | undefined)
            ?.approval_mode;
        },
        { timeout: 15_000 }
      )
      .toBe("auto-apply");
    // Back to the panel's own Chat tab (not the campaign screen's).
    await page
      .getByTestId("assistant-dock")
      .getByRole("tab", { name: "Chat" })
      .click();
  }

  /** Starts a new conversation and sends one message. */
  async function askAssistant(page: Page, message: string) {
    await page.getByRole("button", { name: "New conversation" }).click();
    await page.getByPlaceholder(/Ask the assistant/).fill(message);
    await page.getByRole("button", { name: "Send to assistant" }).click();
  }

  /** One proposal card, by a piece of text its preview carries. */
  function cardWith(page: Page, text: string) {
    return page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: text });
  }

  /** The saved proposals on this campaign's conversations, as the GM reads them. */
  async function savedProposals() {
    const { data: conversations, error: conversationsError } = await gm.client
      .from("assistant_conversations")
      .select("id")
      .eq("campaign_id", campaignId);
    if (conversationsError) {
      throw new Error(
        `e2e: could not read conversations: ${conversationsError.message}`
      );
    }
    const conversationIds = (conversations ?? []).map(
      (row) => (row as { id: string }).id
    );
    if (conversationIds.length === 0) {
      return [];
    }
    const { data: messages, error: messagesError } = await gm.client
      .from("assistant_messages")
      .select("id")
      .in("conversation_id", conversationIds);
    if (messagesError) {
      throw new Error(`e2e: could not read messages: ${messagesError.message}`);
    }
    const messageIds = (messages ?? []).map((row) => (row as { id: string }).id);
    if (messageIds.length === 0) {
      return [];
    }
    const { data, error } = await gm.client
      .from("assistant_proposals")
      .select("kind,state,problem,proposal,applied_automatically")
      .in("message_id", messageIds);
    if (error) {
      throw new Error(`e2e: could not read proposals: ${error.message}`);
    }
    return (data ?? []) as Array<{
      kind: string;
      state: string;
      problem: string | null;
      proposal: unknown;
      applied_automatically: boolean;
    }>;
  }

  /**
   * How many of this campaign's proposals mentioning `text` are applied
   * automatically. Counted by name, because both tests share the campaign
   * and every earlier auto apply is still on its reply.
   */
  async function autoAppliedCount(text: string): Promise<number> {
    return (await savedProposals()).filter(
      (row) =>
        row.state === "applied" &&
        row.applied_automatically === true &&
        JSON.stringify(row.proposal).includes(text)
    ).length;
  }

  /** The names of the world's locations, lore entries and NPCs, and the note titles. */
  async function worldNames(): Promise<{
    locations: string[];
    lore: string[];
    npcs: Array<{ name: string; voice: string | null }>;
    notes: string[];
  }> {
    const [locations, lore, npcs, notes] = await Promise.all([
      gm.client.from("world_locations").select("name").eq("world_id", worldId),
      gm.client.from("world_lore").select("name").eq("world_id", worldId),
      gm.client
        .from("world_npcs")
        .select("name,voice")
        .eq("world_id", worldId)
        .eq("name", npcName),
      gm.client
        .from("campaign_notes")
        .select("title")
        .eq("campaign_id", campaignId),
    ]);
    for (const result of [locations, lore, npcs, notes]) {
      if (result.error) {
        throw new Error(`e2e: could not read the world: ${result.error.message}`);
      }
    }
    return {
      locations: (locations.data ?? []).map((row) => (row as { name: string }).name),
      lore: (lore.data ?? []).map((row) => (row as { name: string }).name),
      npcs: (npcs.data ?? []) as Array<{ name: string; voice: string | null }>,
      notes: (notes.data ?? []).map(
        (row) => (row as { title: string }).title
      ),
    };
  }

  /** Opens a campaign note's editor from the campaign page's My notes tab. */
  async function openNoteEditor(page: Page, title: string) {
    const sections = page.getByRole("tablist", { name: "Campaign sections" });
    await expect(
      sections.getByRole("tab", { name: "My notes", exact: true })
    ).toBeVisible();
    await sections.getByRole("tab", { name: "My notes", exact: true }).click();
    await expect(page.getByText(title).first()).toBeVisible();
    await page.getByText(title).first().click();
    const editor = page.getByRole("textbox", { name: "Note text" });
    await expect(editor).toBeVisible();
    return editor;
  }

  test("with auto-apply on, a proposed location, lore entry and note land without a click and still read Applied automatically after a reload", async ({
    page,
  }) => {
    test.setTimeout(240_000);
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    // The stand-in proposes one of each new kind in a single reply.
    fake.chunks = ["Here is the world behind the gate."];
    fake.toolCalls = [
      {
        index: 0,
        name: "propose_campaign_item",
        arguments: {
          kind: "location",
          name: locationName,
          description: locationDescription,
        },
      },
      {
        index: 1,
        name: "propose_campaign_item",
        arguments: { kind: "lore", name: loreName, text: loreText },
      },
      {
        index: 2,
        name: "propose_campaign_item",
        arguments: { kind: "note", name: newNoteTitle, body: newNoteBody },
      },
    ];

    await setAutoApply(page);
    await askAssistant(page, "propose a location, a lore entry and a note");

    // Each card appears applied, and nobody clicked Apply: the cards say
    // so, and there is no Apply button to click.
    for (const text of [locationName, loreName, newNoteTitle]) {
      const card = cardWith(page, text);
      await expect(card).toBeVisible();
      await expect(card).toContainText("Applied automatically");
      await expect(
        card.getByRole("button", { name: "Apply proposal" })
      ).toHaveCount(0);
    }

    // The location, the lore entry and the note are in the campaign,
    // written through the GM's own session, and each row is saved applied
    // with the applied-automatically flag.
    await expect
      .poll(async () => (await worldNames()).locations, { timeout: 30_000 })
      .toContain(locationName);
    await expect
      .poll(async () => (await worldNames()).lore, { timeout: 30_000 })
      .toContain(loreName);
    await expect
      .poll(async () => (await worldNames()).notes, { timeout: 30_000 })
      .toContain(newNoteTitle);
    for (const text of [locationName, loreName, newNoteTitle]) {
      await expect.poll(() => autoAppliedCount(text), { timeout: 30_000 }).toBe(1);
    }

    // The note's body went through the note server session, which persists
    // its saved copy on its own delay.
    const { data: newNote, error: newNoteError } = await gm.client
      .from("campaign_notes")
      .select("id")
      .eq("campaign_id", campaignId)
      .eq("title", newNoteTitle)
      .single();
    if (newNoteError) {
      throw new Error(`e2e: could not read the new note: ${newNoteError.message}`);
    }
    await waitForSavedNoteText(
      gm.client,
      { kind: "campaign", id: (newNote as { id: string }).id },
      newNoteBody
    );

    // After a reload the screens the GM reads show them: the Locations,
    // Lore and My notes tabs, opened as the GM. A change that writes rows
    // a screen reads is proved by that screen, not by reading the row back
    // (CODING_STANDARDS.md, project rule; incident #700).
    await page.reload();
    const sections = page.getByRole("tablist", { name: "Campaign sections" });
    for (const entry of [
      { tab: "Locations", name: locationName },
      { tab: "Lore", name: loreName },
      { tab: "My notes", name: newNoteTitle },
    ]) {
      await sections
        .getByRole("tab", { name: entry.tab, exact: true })
        .click();
      await expect(page.getByText(entry.name).first()).toBeVisible();
    }

    // Every card still reads Applied automatically, with no buttons, and
    // nothing was applied a second time.
    await openPanel(page);
    for (const text of [locationName, loreName, newNoteTitle]) {
      const card = cardWith(page, text);
      await expect(card).toContainText("Applied automatically");
      await expect(
        card.getByRole("button", { name: "Apply proposal" })
      ).toHaveCount(0);
    }
    for (const text of [locationName, loreName, newNoteTitle]) {
      await expect
        .poll(() => autoAppliedCount(text), { timeout: 30_000 })
        .toBe(1);
    }
    const after = await worldNames();
    expect(after.locations.filter((name) => name === locationName)).toHaveLength(1);
    expect(after.lore.filter((name) => name === loreName)).toHaveLength(1);
    expect(after.notes.filter((title) => title === newNoteTitle)).toHaveLength(1);
  });

  test("with auto-apply on, an NPC edit and a note edit apply themselves, and the note open in a second page keeps the change", async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    const firstContext = await browser.newContext();
    const secondContext = await browser.newContext();
    try {
      const page = await firstContext.newPage();
      await setAutoApply(page);

      // The note, open in a second page before anything is proposed: its
      // editor holds the current body.
      const secondPage = await secondContext.newPage();
      await signInAs(secondPage, config, gm, campaignUrl(campaignId));
      const editor = await openNoteEditor(secondPage, editedNoteTitle);
      await expect(editor).toContainText(oldNoteBody);

      // The stand-in proposes an NPC edit and a note edit in one reply.
      fake.chunks = ["Here are the edits."];
      fake.toolCalls = [
        {
          index: 0,
          name: "propose_campaign_item",
          arguments: {
            kind: "npc-edit",
            name: npcName,
            changes: { voice: newNpcVoice },
          },
        },
        {
          index: 1,
          name: "propose_campaign_item",
          arguments: {
            kind: "note-edit",
            name: editedNoteTitle,
            changes: { body: editedNoteBody },
          },
        },
      ];
      await askAssistant(page, "edit the elder and the secrets note");

      // Both cards apply themselves: no Apply was clicked.
      const npcCard = cardWith(page, npcName);
      await expect(npcCard).toBeVisible();
      await expect(npcCard).toContainText("Applied automatically");
      await expect(
        npcCard.getByRole("button", { name: "Apply proposal" })
      ).toHaveCount(0);
      const noteCard = cardWith(page, editedNoteTitle);
      await expect(noteCard).toBeVisible();
      await expect(noteCard).toContainText("Applied automatically");
      await expect(
        noteCard.getByRole("button", { name: "Apply proposal" })
      ).toHaveCount(0);

      // The NPC's voice changed through the GM's own call.
      await expect
        .poll(async () => (await worldNames()).npcs[0]?.voice ?? "", {
          timeout: 30_000,
        })
        .toBe(newNpcVoice);

      // The second page's open editor receives the new body through the
      // note server session, and the note server persists its saved copy.
      await expect(editor).toContainText(editedNoteBody, { timeout: 30_000 });
      await waitForSavedNoteText(
        gm.client,
        { kind: "campaign", id: editedNoteId },
        editedNoteBody
      );

      // The change survives a reload of the page that had the note open,
      // and the saved rows stay applied automatically: nothing is applied
      // a second time, and neither edit waits for a click.
      await secondPage.reload();
      const reopened = await openNoteEditor(secondPage, editedNoteTitle);
      await expect(reopened).toContainText(editedNoteBody);
      for (const text of [npcName, editedNoteTitle]) {
        await expect
          .poll(() => autoAppliedCount(text), { timeout: 30_000 })
          .toBe(1);
      }
    } finally {
      await firstContext.close().catch(() => undefined);
      await secondContext.close().catch(() => undefined);
    }
  });
});
