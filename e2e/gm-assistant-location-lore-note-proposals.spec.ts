import { test, expect } from "./test";
import type { Page } from "@playwright/test";
import {
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  resolveEnvFile,
  signInAs,
  stackConfig,
  waitForSavedNoteText,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { expectOnCampaignScreen } from "./gm-assistant-auto-apply-helpers";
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
 * GM assistant location, lore and note proposal cards (#408, spec #251):
 * the GM opens the assistant from the campaign screen, the stand-in
 * model proposes a location, a lore entry and a campaign note with
 * propose_campaign_item calls, and the GM applies each from its card —
 * the location lands in the campaign's world with its description and
 * GM details in its note documents, the lore entry with its text, the
 * note as a GM-only campaign note with its body — and dismisses a
 * second location, adding nothing. After a reload every card still
 * shows its saved state.
 *
 * The fake OpenAI-compatible server stands in for the model (the same
 * pattern as the other gm-assistant specs): the spec points the stack's
 * functions container at it over host.docker.internal, then restores
 * the pristine config, so the run never touches a real provider.
 * Nothing here may skip: setup throws without a running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4033);
const TEST_API_KEY = "sk-e2e-gm-assistant-item-proposals-key-001";
const stamp = Date.now();
const campaignName = `E2E Assistant Item Proposals ${stamp}`;
const locationName = `E2E Proposed Kee ${stamp}`;
const locationDescription = `E2E description ${stamp} a drowned keep in the mere`;
const locationGmDetails = `E2E gm details ${stamp} the keeper walks the walls at night`;
const loreName = `E2E Proposed Drowning ${stamp}`;
const loreText = `E2E lore text ${stamp} the keep sank in a single night`;
const noteName = `E2E Proposed Secrets ${stamp}`;
const noteBody = `E2E note body ${stamp} the harbourmaster knows more than he says`;
const dismissedLocationName = `E2E Dismissed Keep ${stamp}`;

test.describe("gm assistant location, lore and note proposal cards", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let gm: E2EPerson;
  let people: E2EPerson[] = [];
  let campaignId: string;
  let worldId: string;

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
    gm = await createPerson(config, "e2e-assistant-item-proposals-gm");
    people = [gm];
    campaignId = await createCampaignAs(gm, campaignName, "co-op");

    // The campaign's linked world, which a new location and lore entry
    // are created in.
    worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: "E2E Assistant Item Proposals world",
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

  /** Opens the assistant panel on the campaign and starts a conversation. */
  async function openAssistant(page: Page) {
    await signInAs(page, config, gm, campaignUrl(campaignId));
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

  /** The saved proposals on the campaign's conversations, as the GM reads them. */
  async function savedProposals() {
    const { data: conversations, error: conversationsError } =
      await gm.client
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

  /** The world locations row named `name`, with its id. */
  async function worldLocation(name: string) {
    const { data, error } = await gm.client
      .from("world_locations")
      .select("id,name")
      .eq("world_id", worldId)
      .eq("name", name);
    if (error) {
      throw new Error(`e2e: could not read world locations: ${error.message}`);
    }
    return (data ?? []) as Array<{ id: string; name: string }>;
  }

  /** The world lore row named `name`, with its id. */
  async function worldLore(name: string) {
    const { data, error } = await gm.client
      .from("world_lore")
      .select("id,name")
      .eq("world_id", worldId)
      .eq("name", name);
    if (error) {
      throw new Error(`e2e: could not read world lore: ${error.message}`);
    }
    return (data ?? []) as Array<{ id: string; name: string }>;
  }

  /** The campaign note titled `title`, with its id and shared flag. */
  async function campaignNote(title: string) {
    const { data, error } = await gm.client
      .from("campaign_notes")
      .select("id,title,shared")
      .eq("campaign_id", campaignId)
      .eq("title", title);
    if (error) {
      throw new Error(`e2e: could not read campaign notes: ${error.message}`);
    }
    return (data ?? []) as Array<{ id: string; title: string; shared: boolean }>;
  }

  /** The public and GM-only note ids of one world item. */
  async function worldItemNoteIds(
    column: "location_id" | "lore_id",
    itemId: string
  ) {
    const { data, error } = await gm.client
      .from("world_notes")
      .select("id,gm_only")
      .eq(column, itemId);
    if (error) {
      throw new Error(`e2e: could not read world notes: ${error.message}`);
    }
    const rows = (data ?? []) as Array<{ id: string; gm_only: boolean }>;
    return {
      publicNoteId: rows.find((row) => !row.gm_only)?.id,
      gmNoteId: rows.find((row) => row.gm_only)?.id,
    };
  }

  test("the GM applies a proposed location, lore entry and note; each card shows Applied after a reload", async ({
    page,
  }) => {
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    // The stand-in proposes three items in one reply.
    fake.chunks = ["Here are three items."];
    fake.toolCalls = [
      {
        index: 0,
        name: "propose_campaign_item",
        arguments: {
          kind: "location",
          name: locationName,
          description: locationDescription,
          gmDetails: locationGmDetails,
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
        arguments: { kind: "note", name: noteName, body: noteBody },
      },
    ];

    await openAssistant(page);
    await sendToAssistant(page, "propose a location, a lore entry and a note");

    const locationCard = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: locationName });
    await expect(locationCard).toBeVisible();
    await expect(locationCard).toContainText(locationDescription);
    await expect(locationCard).toContainText(locationGmDetails);
    const loreCard = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: loreName });
    await expect(loreCard).toBeVisible();
    await expect(loreCard).toContainText(loreText);
    const noteCard = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: noteName });
    await expect(noteCard).toBeVisible();
    await expect(noteCard).toContainText(noteBody);
    // A note proposal reads as GM-only unless it says otherwise.
    await expect(noteCard).toContainText("GM-only");

    // Applying each card creates the item through the GM's own calls.
    await locationCard.getByRole("button", { name: "Apply proposal" }).click();
    await expect(locationCard).toContainText("Applied");
    await loreCard.getByRole("button", { name: "Apply proposal" }).click();
    await expect(loreCard).toContainText("Applied");
    await noteCard.getByRole("button", { name: "Apply proposal" }).click();
    await expect(noteCard).toContainText("Applied");

    // The location lands in the campaign's world, named as proposed.
    await expect
      .poll(async () => (await worldLocation(locationName)).length, {
        timeout: 30_000,
      })
      .toBe(1);
    const location = (await worldLocation(locationName))[0];
    // Its description and GM details live in its note documents: the
    // description in the note shared with players, the GM details in
    // the GM-only note (the note server persists its copy on its own
    // delay).
    const locationNotes = await worldItemNoteIds("location_id", location.id);
    expect(locationNotes.publicNoteId).toBeDefined();
    expect(locationNotes.gmNoteId).toBeDefined();
    await waitForSavedNoteText(
      gm.client,
      { kind: "world", id: locationNotes.publicNoteId as string },
      locationDescription
    );
    await waitForSavedNoteText(
      gm.client,
      { kind: "world", id: locationNotes.gmNoteId as string },
      locationGmDetails
    );

    // The lore entry lands in the world with its text in its note.
    await expect
      .poll(async () => (await worldLore(loreName)).length, { timeout: 30_000 })
      .toBe(1);
    const lore = (await worldLore(loreName))[0];
    const loreNotes = await worldItemNoteIds("lore_id", lore.id);
    expect(loreNotes.publicNoteId).toBeDefined();
    await waitForSavedNoteText(
      gm.client,
      { kind: "world", id: loreNotes.publicNoteId as string },
      loreText
    );

    // The note lands as a GM-only campaign note with its body.
    await expect
      .poll(async () => (await campaignNote(noteName)).length, {
        timeout: 30_000,
      })
      .toBe(1);
    const note = (await campaignNote(noteName))[0];
    expect(note.shared).toBe(false);
    await waitForSavedNoteText(
      gm.client,
      { kind: "campaign", id: note.id },
      noteBody
    );

    // Each proposal is saved applied on its reply.
    await expect
      .poll(
        async () =>
          (await savedProposals()).filter((row) => row.state === "applied")
            .length,
        { timeout: 30_000 }
      )
      .toBe(3);

    // After a reload each card still shows Applied, with no buttons.
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Assistant", exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Assistant", exact: true }).click();
    await expect(page.getByText("GM assistant")).toBeVisible();
    for (const name of [locationName, loreName, noteName]) {
      const card = page
        .getByRole("region", { name: "Assistant proposal" })
        .filter({ hasText: name });
      await expect(card).toContainText("Applied");
      await expect(
        card.getByRole("button", { name: "Apply proposal" })
      ).toHaveCount(0);
      await expect(
        card.getByRole("button", { name: "Dismiss proposal" })
      ).toHaveCount(0);
    }

    // Each applied item is on the GM's own screen, not only in the rows
    // read back above: after a reload (panel closed) open the
    // Locations, Lore and My notes tabs and see each name
    // (CODING_STANDARDS.md project rule).
    await page.reload();
    await expectOnCampaignScreen(page, "Locations", locationName);
    await expectOnCampaignScreen(page, "Lore", loreName);
    await expectOnCampaignScreen(page, "My notes", noteName);
  });

  test("a dismissed card stays dismissed after a reload and nothing is created", async ({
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
          kind: "location",
          name: dismissedLocationName,
          description: "A keep nobody builds.",
        },
      },
    ];

    await openAssistant(page);
    await sendToAssistant(page, "propose a location");

    const card = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: dismissedLocationName });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Dismiss proposal" }).click();
    await expect(card).toContainText("Dismissed");

    // The dismissal is saved; the world gains no location.
    await expect
      .poll(
        async () =>
          (await savedProposals()).filter(
            (row) =>
              row.state === "dismissed" &&
              JSON.stringify(row.proposal).includes(dismissedLocationName)
          ).length,
        { timeout: 30_000 }
      )
      .toBe(1);
    expect(await worldLocation(dismissedLocationName)).toHaveLength(0);

    // After a reload the card still shows Dismissed, with no buttons,
    // and nothing was created.
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Assistant", exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Assistant", exact: true }).click();
    await expect(page.getByText("GM assistant")).toBeVisible();
    const reloadedCard = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: dismissedLocationName });
    await expect(reloadedCard).toContainText("Dismissed");
    await expect(
      reloadedCard.getByRole("button", { name: "Apply proposal" })
    ).toHaveCount(0);
    await expect(
      reloadedCard.getByRole("button", { name: "Dismiss proposal" })
    ).toHaveCount(0);
    expect(await worldLocation(dismissedLocationName)).toHaveLength(0);
  });
});
