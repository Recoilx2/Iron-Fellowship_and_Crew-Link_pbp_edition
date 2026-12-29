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
 * GM assistant NPC proposal cards (#407, spec #251): the GM opens the
 * assistant from the campaign screen, the stand-in model proposes two
 * NPCs with propose_campaign_item calls, and the GM applies one from
 * its card — the NPC lands in the campaign's world with its voice —
 * and dismisses the other, adding nothing. After a reload both cards
 * still show their saved states. A proposal without a voice, and one
 * in a campaign with no linked world, show as invalid with the problem
 * and no Apply.
 *
 * The fake OpenAI-compatible server stands in for the model (the same
 * pattern as the other gm-assistant specs): the spec points the stack's
 * functions container at it over host.docker.internal, then restores
 * the pristine config, so the run never touches a real provider.
 * Nothing here may skip: setup throws without a running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4031);
const TEST_API_KEY = "sk-e2e-gm-assistant-npc-proposals-key-001";
const stamp = Date.now();
const campaignName = `E2E Assistant NPC Proposals ${stamp}`;
const noWorldCampaignName = `E2E Assistant NPC Proposals No World ${stamp}`;
const npcName = `E2E Proposed Elder ${stamp}`;
const npcVoice = `E2E voice ${stamp} speaks in short, clipped sentences`;
const dismissedNpcName = `E2E Dismissed Elder ${stamp}`;

test.describe("gm assistant NPC proposal cards", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let gm: E2EPerson;
  let people: E2EPerson[] = [];
  let campaignId: string;
  let noWorldCampaignId: string;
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
    gm = await createPerson(config, "e2e-assistant-npc-proposals-gm");
    people = [gm];
    campaignId = await createCampaignAs(gm, campaignName, "co-op");
    noWorldCampaignId = await createCampaignAs(gm, noWorldCampaignName, "co-op");

    // The campaign's linked world, which a new NPC is created in. The
    // second campaign deliberately keeps none.
    worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: "E2E Assistant Proposals world",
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
      for (const id of [campaignId, noWorldCampaignId]) {
        if (id) {
          await deleteCampaignAsAdmin(config, id).catch(() => undefined);
        }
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

  async function worldNpcCount(name: string): Promise<number> {
    const { data, error } = await gm.client
      .from("world_npcs")
      .select("id")
      .eq("world_id", worldId)
      .eq("name", name);
    if (error) {
      throw new Error(`e2e: could not read world NPCs: ${error.message}`);
    }
    return data?.length ?? 0;
  }

  test("the GM applies a proposed NPC and dismisses another; both cards survive a reload", async ({
    page,
  }) => {
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    // The stand-in proposes two NPCs in one reply.
    fake.chunks = ["Here are two NPCs."];
    fake.toolCalls = [
      {
        index: 0,
        name: "propose_campaign_item",
        arguments: { kind: "npc", name: npcName, voice: npcVoice },
      },
      {
        index: 1,
        name: "propose_campaign_item",
        arguments: {
          kind: "npc",
          name: dismissedNpcName,
          voice: "A voice nobody hears.",
        },
      },
    ];

    await openAssistant(page, campaignId);
    await sendToAssistant(page, "propose two NPCs");

    const appliedCard = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: npcName });
    await expect(appliedCard).toBeVisible();
    await expect(
      appliedCard.getByRole("button", { name: "Apply proposal" })
    ).toBeVisible();
    const dismissedCard = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: dismissedNpcName });
    await expect(dismissedCard).toBeVisible();

    // One reply carrying two proposals reads as one message: its text
    // shows once, with both cards under it.
    await expect(
      page.getByText("Here are two NPCs.", { exact: true })
    ).toHaveCount(1);

    // Applying the card creates the NPC in the campaign's world, with
    // its voice, and marks the proposal applied.
    await appliedCard.getByRole("button", { name: "Apply proposal" }).click();
    await expect(appliedCard).toContainText("Applied");
    await expect
      .poll(() => worldNpcCount(npcName), { timeout: 30_000 })
      .toBe(1);
    const { data: npcRows, error: npcError } = await gm.client
      .from("world_npcs")
      .select("voice")
      .eq("world_id", worldId)
      .eq("name", npcName);
    if (npcError) {
      throw new Error(`e2e: could not read the world NPC: ${npcError.message}`);
    }
    expect((npcRows ?? []).map((row) => (row as { voice: string }).voice)).toEqual([
      npcVoice,
    ]);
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

    // Dismissing the other card saves only the dismissed state; the
    // world gains nothing.
    await dismissedCard
      .getByRole("button", { name: "Dismiss proposal" })
      .click();
    await expect(dismissedCard).toContainText("Dismissed");
    await expect
      .poll(
        async () =>
          (await savedProposals(campaignId)).filter(
            (row) =>
              row.state === "dismissed" &&
              JSON.stringify(row.proposal).includes(dismissedNpcName)
          ).length,
        { timeout: 30_000 }
      )
      .toBe(1);
    expect(await worldNpcCount(dismissedNpcName)).toBe(0);

    // After a reload both cards still show their saved states, with no
    // buttons offered.
    await page.reload();
    await expect(
      page.getByRole("button", { name: "Assistant", exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Assistant", exact: true }).click();
    await expect(page.getByText("GM assistant")).toBeVisible();
    const reloadedAppliedCard = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: npcName });
    await expect(reloadedAppliedCard).toContainText("Applied");
    await expect(
      reloadedAppliedCard.getByRole("button", { name: "Apply proposal" })
    ).toHaveCount(0);
    const reloadedDismissedCard = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: dismissedNpcName });
    await expect(reloadedDismissedCard).toContainText("Dismissed");
    await expect(
      reloadedDismissedCard.getByRole("button", { name: "Dismiss proposal" })
    ).toHaveCount(0);
    await expect(
      page.getByText("Here are two NPCs.", { exact: true })
    ).toHaveCount(1);

    // The applied NPC is on the GM's NPCs screen, not only in the world
    // read back above: after a reload (panel closed) open the NPCs tab
    // and see its name (CODING_STANDARDS.md project rule).
    await page.reload();
    await expectOnCampaignScreen(page, "NPCs", npcName);
  });

  test("a proposal without a voice shows as invalid with the problem and no Apply", async ({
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
        arguments: { kind: "npc", name: `E2E No Voice ${stamp}` },
      },
    ];

    await openAssistant(page, campaignId);
    await sendToAssistant(page, "propose an NPC without a voice");

    const card = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: `E2E No Voice ${stamp}` });
    await expect(card).toBeVisible();
    await expect(card).toContainText(/voice/i);
    await expect(
      card.getByRole("button", { name: "Apply proposal" })
    ).toHaveCount(0);

    // The saved row carries the invalid state and the problem.
    await expect
      .poll(
        async () =>
          (await savedProposals(campaignId)).filter(
            (row) =>
              row.state === "invalid" &&
              (row.problem ?? "").toLowerCase().includes("voice")
          ).length,
        { timeout: 30_000 }
      )
      .toBeGreaterThan(0);
    expect(await worldNpcCount(`E2E No Voice ${stamp}`)).toBe(0);
  });

  test("a proposal in a campaign with no linked world shows as invalid with the problem and no Apply", async ({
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
          kind: "npc",
          name: `E2E No World Elder ${stamp}`,
          voice: "A voice with nowhere to live.",
        },
      },
    ];

    await openAssistant(page, noWorldCampaignId);
    await sendToAssistant(page, "propose an NPC");

    const card = page
      .getByRole("region", { name: "Assistant proposal" })
      .filter({ hasText: `E2E No World Elder ${stamp}` });
    await expect(card).toBeVisible();
    await expect(card).toContainText(/world/i);
    await expect(
      card.getByRole("button", { name: "Apply proposal" })
    ).toHaveCount(0);

    await expect
      .poll(
        async () =>
          (await savedProposals(noWorldCampaignId)).filter(
            (row) =>
              row.state === "invalid" &&
              (row.problem ?? "").toLowerCase().includes("world")
          ).length,
        { timeout: 30_000 }
      )
      .toBeGreaterThan(0);
  });
});
