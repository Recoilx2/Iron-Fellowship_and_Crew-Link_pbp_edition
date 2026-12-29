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
 * GM assistant NPC edit proposals (#418, spec #251): the stand-in model
 * proposes an edit to an existing NPC — the arguments name the NPC and
 * the changed fields — and the GM applies it from its card. The card
 * previews each changed field beside its current value; Apply updates
 * only those fields through the GM's own calls, and the notes through
 * the note server session, so the NPC open in a second page shows the
 * change live. After a reload the card still shows Applied. An edit
 * naming an NPC outside this campaign's world — here, one in another
 * campaign the same GM runs — shows as invalid with the problem.
 *
 * The fake OpenAI-compatible server stands in for the model (the same
 * pattern as the other gm-assistant specs): the spec points the stack's
 * functions container at it over host.docker.internal, then restores
 * the pristine config, so the run never touches a real provider.
 * Nothing here may skip: setup throws without a running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4032);
const TEST_API_KEY = "sk-e2e-gm-assistant-npc-edit-proposals-key-001";
const stamp = Date.now();
const campaignName = `E2E Assistant NPC Edits ${stamp}`;
const otherCampaignName = `E2E Assistant NPC Edits Other ${stamp}`;
const npcName = `E2E Edit Elder ${stamp}`;
const otherNpcName = `E2E Other World Elder ${stamp}`;
const oldVoice = `E2E old voice ${stamp} speaks softly`;
const newVoice = `E2E new voice ${stamp} speaks gruffly`;
const oldPublicNotes = `E2E old public notes ${stamp} she ferries travellers`;
const newPublicNotes = `E2E new public notes ${stamp} she fears the harbourmaster`;
const oldGmNotes = `E2E old GM notes ${stamp} she owes the harbourmaster`;
const newGmNotes = `E2E new GM notes ${stamp} she owes far more than she says`;

test.describe("gm assistant NPC edit proposals", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let gm: E2EPerson;
  let people: E2EPerson[] = [];
  let campaignId: string;
  let otherCampaignId: string;
  let worldId: string;
  let otherWorldId: string;
  let npcId: string;
  let publicNoteId: string;
  let gmNoteId: string;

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
    gm = await createPerson(config, "e2e-assistant-npc-edits-gm");
    people = [gm];
    campaignId = await createCampaignAs(gm, campaignName, "co-op");
    otherCampaignId = await createCampaignAs(gm, otherCampaignName, "co-op");

    // Two worlds, one per campaign, both owned by the same GM. The NPC
    // being edited lives in the first; the other campaign's NPC lives
    // in the second and must stay out of reach of the first campaign's
    // proposals.
    worldId = crypto.randomUUID();
    otherWorldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert([
      { id: worldId, name: "E2E Assistant Edits world", owner_ids: [gm.userId] },
      {
        id: otherWorldId,
        name: "E2E Assistant Edits other world",
        owner_ids: [gm.userId],
      },
    ]);
    if (worldError) {
      throw new Error(`e2e: could not create worlds: ${worldError.message}`);
    }
    const { error: linkError } = await gm.client
      .from("campaigns")
      .update({ world_id: worldId })
      .eq("id", campaignId);
    if (linkError) {
      throw new Error(`e2e: could not link world: ${linkError.message}`);
    }
    const { error: otherLinkError } = await gm.client
      .from("campaigns")
      .update({ world_id: otherWorldId })
      .eq("id", otherCampaignId);
    if (otherLinkError) {
      throw new Error(`e2e: could not link other world: ${otherLinkError.message}`);
    }

    npcId = crypto.randomUUID();
    const { error: npcError } = await gm.client.from("world_npcs").insert({
      id: npcId,
      world_id: worldId,
      name: npcName,
      voice: oldVoice,
      pronouns: "she/her",
      shared_with_players: true,
    });
    if (npcError) {
      throw new Error(`e2e: could not create NPC: ${npcError.message}`);
    }
    const { error: otherNpcError } = await gm.client.from("world_npcs").insert({
      id: crypto.randomUUID(),
      world_id: otherWorldId,
      name: otherNpcName,
      voice: "A voice in the other campaign.",
      shared_with_players: true,
    });
    if (otherNpcError) {
      throw new Error(`e2e: could not create other NPC: ${otherNpcError.message}`);
    }

    // The NPC's public and GM-only notes, with their saved copies seeded
    // so the card can preview old beside new and the second page's
    // editor has text to show before the apply.
    publicNoteId = crypto.randomUUID();
    gmNoteId = crypto.randomUUID();
    const { error: notesError } = await gm.client.from("world_notes").insert([
      { id: publicNoteId, world_id: worldId, npc_id: npcId, gm_only: false },
      { id: gmNoteId, world_id: worldId, npc_id: npcId, gm_only: true },
    ]);
    if (notesError) {
      throw new Error(`e2e: could not create note rows: ${notesError.message}`);
    }
    const { error: contentsError } = await gm.client
      .from("world_note_contents")
      .insert([
        { note_id: publicNoteId, content: noteContentBase64(oldPublicNotes) },
        { note_id: gmNoteId, content: noteContentBase64(oldGmNotes) },
      ]);
    if (contentsError) {
      throw new Error(`e2e: could not seed note contents: ${contentsError.message}`);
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
      for (const id of [campaignId, otherCampaignId]) {
        if (id) {
          await deleteCampaignAsAdmin(config, id).catch(() => undefined);
        }
      }
      for (const id of [worldId, otherWorldId]) {
        if (id) {
          await gm.client
            .from("worlds")
            .delete()
            .eq("id", id)
            .then(() => undefined, () => undefined);
        }
      }
      await Promise.all(
        people.map((person) =>
          deletePerson(config, person.userId).catch(() => undefined)
        )
      );
      people = [];
    }
  });

  /** Opens the assistant panel on a campaign and starts a conversation. */
  async function openAssistant(page: Page, id: string) {
    await signInAs(page, config, gm, campaignUrl(id));
    await expect(
      page.getByRole("button", { name: "Assistant", exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Assistant", exact: true }).click();
    await expect(page.getByText("GM assistant")).toBeVisible();
    await page.getByRole("button", { name: "New conversation" }).click();
  }

  /** Sends one message to the assistant and waits for the reply. */
  async function sendToAssistant(page: Page, message: string) {
    await page.getByPlaceholder(/Ask the assistant/).fill(message);
    await page.getByRole("button", { name: "Send to assistant" }).click();
  }

  /** The saved proposals on a campaign's conversations, as the GM reads them. */
  async function savedProposals(id: string) {
    const { data: conversations, error: conversationsError } =
      await gm.client
        .from("assistant_conversations")
        .select("id")
        .eq("campaign_id", id);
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
      .select("kind,state,problem,proposal")
      .in("message_id", messageIds);
    if (error) {
      throw new Error(`e2e: could not read proposals: ${error.message}`);
    }
    return (data ?? []) as Array<{
      kind: string;
      state: string;
      problem: string | null;
      proposal: unknown;
    }>;
  }

  async function savedVoice(): Promise<string> {
    const { data, error } = await gm.client
      .from("world_npcs")
      .select("voice")
      .eq("id", npcId)
      .single();
    if (error) {
      throw new Error(`e2e: could not read the NPC: ${error.message}`);
    }
    return (data?.voice as string | null) ?? "";
  }

  /** Opens the NPC's editor from the campaign page's NPCs tab. */
  async function openNpcEditor(page: Page) {
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();
    const sections = page.getByRole("tablist", { name: "Campaign sections" });
    await expect(
      sections.getByRole("tab", { name: "NPCs", exact: true })
    ).toBeVisible();
    await sections.getByRole("tab", { name: "NPCs", exact: true }).click();
    await expect(page.getByText(npcName).first()).toBeVisible();
    await page.getByText(npcName).first().click();
    const voiceField = page.getByLabel("Voice", { exact: true });
    await expect(voiceField).toBeVisible();
    return voiceField;
  }

  test("Apply updates the NPC's fields and notes while the NPC is open in a second page; the card shows Applied after a reload", async ({
    browser,
  }) => {
    test.setTimeout(180_000);
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    // The stand-in proposes one edit: the NPC named, the changed fields.
    fake.chunks = ["Here is the edit."];
    fake.toolCalls = [
      {
        index: 0,
        name: "propose_campaign_item",
        arguments: {
          kind: "npc-edit",
          name: npcName,
          changes: {
            voice: newVoice,
            notes: newPublicNotes,
            gmNotes: newGmNotes,
          },
        },
      },
    ];

    const firstContext = await browser.newContext();
    const secondContext = await browser.newContext();
    try {
      const firstPage = await firstContext.newPage();
      await openAssistant(firstPage, campaignId);
      await sendToAssistant(firstPage, "edit the elder");

      // The card names the NPC and previews each changed field beside
      // its current value.
      const card = firstPage
        .getByRole("region", { name: "Assistant proposal" })
        .filter({ hasText: npcName });
      await expect(card).toBeVisible();
      await expect(card).toContainText(oldVoice);
      await expect(card).toContainText(newVoice);
      await expect(card).toContainText(oldPublicNotes);
      await expect(card).toContainText(newPublicNotes);
      await expect(card).toContainText(oldGmNotes);
      await expect(card).toContainText(newGmNotes);

      // The same NPC, open in a second page before the apply: its voice
      // field and its GM notes editor show the current values. (In a
      // co-op campaign the GM notes editor is the notes editor the NPC
      // page shows the GM.)
      const secondPage = await secondContext.newPage();
      await signInAs(secondPage, config, gm, campaignUrl(campaignId));
      const voiceField = await openNpcEditor(secondPage);
      await expect(voiceField).toHaveValue(oldVoice);
      const gmNotesEditor = secondPage.getByRole("textbox", { name: "Note text" });
      await expect(gmNotesEditor).toBeVisible();
      await expect(gmNotesEditor).toContainText(oldGmNotes);

      // Apply in the first page: only the changed fields are updated.
      await card.getByRole("button", { name: "Apply proposal" }).click();
      await expect(card).toContainText("Applied");

      // The second page shows the change live: the voice field and the
      // open notes editor both receive it.
      await expect(voiceField).toHaveValue(newVoice, { timeout: 30_000 });
      await expect(gmNotesEditor).toContainText(newGmNotes, { timeout: 30_000 });

      // The saved rows carry the change too; the note server persists
      // its copy on its own delay.
      await expect
        .poll(() => savedVoice(), { timeout: 30_000 })
        .toBe(newVoice);
      await waitForSavedNoteText(
        gm.client,
        { kind: "world", id: publicNoteId },
        newPublicNotes
      );
      await waitForSavedNoteText(
        gm.client,
        { kind: "world", id: gmNoteId },
        newGmNotes
      );
      await expect
        .poll(
          async () =>
            (await savedProposals(campaignId)).filter(
              (row) =>
                row.state === "applied" &&
                JSON.stringify(row.proposal).includes(npcName)
            ).length,
          { timeout: 30_000 }
        )
        .toBe(1);

      // After a reload the card still shows Applied, with no Apply offered.
      await firstPage.reload();
      await expect(
        firstPage.getByRole("button", { name: "Assistant", exact: true })
      ).toBeVisible();
      await firstPage.getByRole("button", { name: "Assistant", exact: true }).click();
      await expect(firstPage.getByText("GM assistant")).toBeVisible();
      const reloadedCard = firstPage
        .getByRole("region", { name: "Assistant proposal" })
        .filter({ hasText: npcName });
      await expect(reloadedCard).toContainText("Applied");
      await expect(
        reloadedCard.getByRole("button", { name: "Apply proposal" })
      ).toHaveCount(0);
    } finally {
      await firstContext.close().catch(() => undefined);
      await secondContext.close().catch(() => undefined);
    }
  });

  test("an edit naming another campaign's NPC (same GM) shows as invalid with the problem and no Apply", async ({
    page,
  }) => {
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    fake.chunks = [];
    fake.toolCalls = [
      {
        index: 0,
        name: "propose_campaign_item",
        arguments: {
          kind: "npc-edit",
          name: otherNpcName,
          changes: { voice: "A voice that must not land." },
        },
      },
    ];

    await openAssistant(page, campaignId);
    await sendToAssistant(page, "edit the other elder");

    const card = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: otherNpcName });
    await expect(card).toBeVisible();
    await expect(card).toContainText(otherNpcName);
    await expect(card).toContainText(/world/i);
    await expect(
      card.getByRole("button", { name: "Apply proposal" })
    ).toHaveCount(0);

    // The saved row carries the invalid state and the problem, and the
    // other campaign's NPC is untouched.
    await expect
      .poll(
        async () =>
          (await savedProposals(campaignId)).filter(
            (row) =>
              row.state === "invalid" &&
              (row.problem ?? "").toLowerCase().includes("world")
          ).length,
        { timeout: 30_000 }
      )
      .toBeGreaterThan(0);
    const { data: otherNpc, error: otherNpcError } = await gm.client
      .from("world_npcs")
      .select("voice")
      .eq("world_id", otherWorldId)
      .eq("name", otherNpcName);
    if (otherNpcError) {
      throw new Error(`e2e: could not read the other NPC: ${otherNpcError.message}`);
    }
    expect(
      (otherNpc ?? []).map((row) => (row as { voice: string }).voice)
    ).toEqual(["A voice in the other campaign."]);
  });
});
