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
 * GM assistant location and note edit proposals (#419, spec #251): the
 * stand-in model proposes an edit to an existing location and an edit
 * to an existing campaign note — each naming the item and the changed
 * fields — and the GM applies both from their cards. Each card previews
 * the changed fields beside their current values; Apply updates only
 * those fields through the GM's own calls, the note text through the
 * note server session, so the item open in a second page shows the
 * change live. After a reload the cards still show Applied. An edit
 * naming a note outside this campaign — here, one in another campaign
 * the same GM runs — shows as invalid with the problem.
 *
 * The fake OpenAI-compatible server stands in for the model (the same
 * pattern as the other gm-assistant specs): the spec points the stack's
 * functions container at it over host.docker.internal, then restores
 * the pristine config, so the run never touches a real provider.
 * Nothing here may skip: setup throws without a running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4034);
const TEST_API_KEY = "sk-e2e-gm-assistant-item-edit-proposals-key-001";
const stamp = Date.now();
const campaignName = `E2E Assistant Item Edits ${stamp}`;
const otherCampaignName = `E2E Assistant Item Edits Other ${stamp}`;
const locationName = `E2E Edit Kee ${stamp}`;
const newLocationName = `E2E Edited Kee ${stamp}`;
const otherLocationName = `E2E Other World Kee ${stamp}`;
const oldGmDetails = `E2E old gm details ${stamp} the keeper walks at night`;
const newGmDetails = `E2E new gm details ${stamp} the keeper walks at dawn`;
const noteTitle = `E2E Edit Secrets ${stamp}`;
const otherNoteTitle = `E2E Other Campaign Secrets ${stamp}`;
const oldNoteBody = `E2E old note body ${stamp} the harbourmaster knows more`;
const newNoteBody = `E2E new note body ${stamp} the harbourmaster knows far more`;

test.describe("gm assistant location and note edit proposals", () => {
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
  let locationId: string;
  let gmNoteId: string;
  let noteId: string;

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
    gm = await createPerson(config, "e2e-assistant-item-edits-gm");
    people = [gm];
    campaignId = await createCampaignAs(gm, campaignName, "co-op");
    otherCampaignId = await createCampaignAs(gm, otherCampaignName, "co-op");

    // Two worlds, one per campaign, both owned by the same GM. The
    // location being edited lives in the first; the other campaign's
    // location and note live in the second and must stay out of reach
    // of the first campaign's proposals.
    worldId = crypto.randomUUID();
    otherWorldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert([
      { id: worldId, name: "E2E Assistant Item Edits world", owner_ids: [gm.userId] },
      {
        id: otherWorldId,
        name: "E2E Assistant Item Edits other world",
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

    locationId = crypto.randomUUID();
    const { error: locationError } = await gm.client.from("world_locations").insert({
      id: locationId,
      world_id: worldId,
      name: locationName,
      shared_with_players: true,
    });
    if (locationError) {
      throw new Error(`e2e: could not create location: ${locationError.message}`);
    }
    const { error: otherLocationError } = await gm.client
      .from("world_locations")
      .insert({
        id: crypto.randomUUID(),
        world_id: otherWorldId,
        name: otherLocationName,
        shared_with_players: true,
      });
    if (otherLocationError) {
      throw new Error(`e2e: could not create other location: ${otherLocationError.message}`);
    }

    // The location's GM-only note, with its saved copy seeded so the
    // card can preview old beside new and the second page's editor has
    // text to show before the apply.
    gmNoteId = crypto.randomUUID();
    const { error: notesError } = await gm.client.from("world_notes").insert([
      { id: gmNoteId, world_id: worldId, location_id: locationId, gm_only: true },
    ]);
    if (notesError) {
      throw new Error(`e2e: could not create note rows: ${notesError.message}`);
    }
    const { error: contentsError } = await gm.client
      .from("world_note_contents")
      .insert([{ note_id: gmNoteId, content: noteContentBase64(oldGmDetails) }]);
    if (contentsError) {
      throw new Error(`e2e: could not seed note contents: ${contentsError.message}`);
    }

    // The campaign note being edited (authored by the GM, so it shows
    // in their My notes) and the other campaign's note.
    noteId = crypto.randomUUID();
    const { error: noteError } = await gm.client.from("campaign_notes").insert([
      {
        id: noteId,
        campaign_id: campaignId,
        title: noteTitle,
        shared: false,
        sort_order: 1,
      },
      {
        id: crypto.randomUUID(),
        campaign_id: otherCampaignId,
        title: otherNoteTitle,
        shared: false,
        sort_order: 1,
      },
    ]);
    if (noteError) {
      throw new Error(`e2e: could not create notes: ${noteError.message}`);
    }
    const { error: noteContentsError } = await gm.client
      .from("campaign_note_contents")
      .insert([{ note_id: noteId, content: noteContentBase64(oldNoteBody) }]);
    if (noteContentsError) {
      throw new Error(`e2e: could not seed note contents: ${noteContentsError.message}`);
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

  /** Opens the location's editor from the campaign page's Locations tab. */
  async function openLocationEditor(page: Page) {
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();
    const sections = page.getByRole("tablist", { name: "Campaign sections" });
    await expect(
      sections.getByRole("tab", { name: "Locations", exact: true })
    ).toBeVisible();
    await sections.getByRole("tab", { name: "Locations", exact: true }).click();
    await expect(page.getByText(locationName).first()).toBeVisible();
    await page.getByText(locationName).first().click();
    // The GM-only notes editor on the location's Notes tab (the default
    // tab), backed by the seeded GM note.
    const editor = page.getByRole("textbox", { name: "Note text" });
    await expect(editor).toBeVisible();
    return editor;
  }

  /** Opens the campaign note's editor from the campaign page's My notes tab. */
  async function openNoteEditor(page: Page) {
    const sections = page.getByRole("tablist", { name: "Campaign sections" });
    await expect(
      sections.getByRole("tab", { name: "My notes", exact: true })
    ).toBeVisible();
    await sections.getByRole("tab", { name: "My notes", exact: true }).click();
    await expect(page.getByText("Campaign Notes")).toBeVisible();
    await expect(page.getByText(noteTitle).first()).toBeVisible();
    await page.getByText(noteTitle).first().click();
    const editor = page.getByRole("textbox", { name: "Note text" });
    await expect(editor).toBeVisible();
    return editor;
  }

  test("Apply on a location edit and a note edit updates each while the item is open in a second page; the cards show Applied after a reload", async ({
    browser,
  }) => {
    test.setTimeout(240_000);
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    // The stand-in proposes two edits in one reply: the location named
    // with its changed fields, the note named with its changed body.
    fake.chunks = ["Here are the edits."];
    fake.toolCalls = [
      {
        index: 0,
        name: "propose_campaign_item",
        arguments: {
          kind: "location-edit",
          name: locationName,
          changes: { name: newLocationName, gmDetails: newGmDetails },
        },
      },
      {
        index: 1,
        name: "propose_campaign_item",
        arguments: {
          kind: "note-edit",
          name: noteTitle,
          changes: { body: newNoteBody },
        },
      },
    ];

    const firstContext = await browser.newContext();
    const secondContext = await browser.newContext();
    try {
      const firstPage = await firstContext.newPage();
      await openAssistant(firstPage, campaignId);
      await sendToAssistant(firstPage, "edit the keep and the secrets note");

      // Each card names the item and previews each changed field beside
      // its current value.
      const locationCard = firstPage
        .getByRole("region", { name: "Assistant proposal" })
        .filter({ hasText: locationName });
      await expect(locationCard).toBeVisible();
      await expect(locationCard).toContainText(locationName);
      await expect(locationCard).toContainText(newLocationName);
      await expect(locationCard).toContainText(oldGmDetails);
      await expect(locationCard).toContainText(newGmDetails);
      const noteCard = firstPage
        .getByRole("region", { name: "Assistant proposal" })
        .filter({ hasText: noteTitle });
      await expect(noteCard).toBeVisible();
      await expect(noteCard).toContainText(oldNoteBody);
      await expect(noteCard).toContainText(newNoteBody);

      // The same location, open in a second page before the apply: its
      // GM notes editor shows the current details.
      const secondPage = await secondContext.newPage();
      await signInAs(secondPage, config, gm, campaignUrl(campaignId));
      const locationEditor = await openLocationEditor(secondPage);
      await expect(locationEditor).toContainText(oldGmDetails);

      // Apply the location edit in the first page: only the changed
      // fields are updated.
      await locationCard.getByRole("button", { name: "Apply proposal" }).click();
      await expect(locationCard).toContainText("Applied");

      // The second page shows the change live: the open GM notes editor
      // receives the new details through the note server session.
      await expect(locationEditor).toContainText(newGmDetails, { timeout: 30_000 });
      // The renamed row carries the change too, and the note server
      // persists its saved copy on its own delay.
      await expect
        .poll(async () => {
          const { data, error } = await gm.client
            .from("world_locations")
            .select("name")
            .eq("id", locationId)
            .single();
          if (error) {
            throw new Error(`e2e: could not read the location: ${error.message}`);
          }
          return (data?.name as string | null) ?? "";
        }, { timeout: 30_000 })
        .toBe(newLocationName);
      await waitForSavedNoteText(
        gm.client,
        { kind: "world", id: gmNoteId },
        newGmDetails
      );

      // The same note, open in the second page before its apply: the
      // editor shows the current body.
      const noteEditor = await openNoteEditor(secondPage);
      await expect(noteEditor).toContainText(oldNoteBody);

      // Apply the note edit in the first page.
      await noteCard.getByRole("button", { name: "Apply proposal" }).click();
      await expect(noteCard).toContainText("Applied");

      // The second page shows the change live in the open editor.
      await expect(noteEditor).toContainText(newNoteBody, { timeout: 30_000 });
      await waitForSavedNoteText(
        gm.client,
        { kind: "campaign", id: noteId },
        newNoteBody
      );

      // Both proposals are saved applied on their reply.
      await expect
        .poll(
          async () =>
            (await savedProposals(campaignId)).filter(
              (row) => row.state === "applied"
            ).length,
          { timeout: 30_000 }
        )
        .toBe(2);

      // After a reload both cards still show Applied, with no Apply offered.
      await firstPage.reload();
      await expect(
        firstPage.getByRole("button", { name: "Assistant", exact: true })
      ).toBeVisible();
      await firstPage.getByRole("button", { name: "Assistant", exact: true }).click();
      await expect(firstPage.getByText("GM assistant")).toBeVisible();
      for (const name of [locationName, noteTitle]) {
        const card = firstPage
          .getByRole("region", { name: "Assistant proposal" })
          .filter({ hasText: name });
        await expect(card).toContainText("Applied");
        await expect(
          card.getByRole("button", { name: "Apply proposal" })
        ).toHaveCount(0);
      }
    } finally {
      await firstContext.close().catch(() => undefined);
      await secondContext.close().catch(() => undefined);
    }
  });

  test("an edit naming another campaign's note (same GM) shows as invalid with the problem and no Apply", async ({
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
          kind: "note-edit",
          name: otherNoteTitle,
          changes: { body: "A body that must not land." },
        },
      },
    ];

    await openAssistant(page, campaignId);
    await sendToAssistant(page, "edit the other note");

    const card = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: otherNoteTitle });
    await expect(card).toBeVisible();
    await expect(card).toContainText(otherNoteTitle);
    await expect(card).toContainText(/campaign/i);
    await expect(
      card.getByRole("button", { name: "Apply proposal" })
    ).toHaveCount(0);

    // The saved row carries the invalid state and the problem, and the
    // other campaign's note is untouched.
    await expect
      .poll(
        async () =>
          (await savedProposals(campaignId)).filter(
            (row) =>
              row.state === "invalid" &&
              (row.problem ?? "").toLowerCase().includes("campaign")
          ).length,
        { timeout: 30_000 }
      )
      .toBeGreaterThan(0);
    const { data: otherNote, error: otherNoteError } = await gm.client
      .from("campaign_notes")
      .select("id")
      .eq("campaign_id", otherCampaignId)
      .eq("title", otherNoteTitle);
    if (otherNoteError) {
      throw new Error(`e2e: could not read the other note: ${otherNoteError.message}`);
    }
    const otherNoteId = (otherNote ?? [])[0]?.id as string | undefined;
    expect(otherNoteId).toBeDefined();
    const { data: otherContent, error: otherContentError } = await gm.client
      .from("campaign_note_contents")
      .select("content")
      .eq("note_id", otherNoteId as string);
    if (otherContentError) {
      throw new Error(`e2e: could not read the other note's content: ${otherContentError.message}`);
    }
    // No content row was ever written for the other campaign's note.
    expect(otherContent ?? []).toHaveLength(0);
  });
});
