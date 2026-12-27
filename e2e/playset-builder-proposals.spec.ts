import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import {
  adminClient,
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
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
 * Playset proposal cards (#379, spec #250): the creator opens the
 * builder for a playset, the stand-in model proposes an NPC and a
 * lore entry with `propose_playset_item` calls (#378), and the
 * creator applies the NPC from its card -- the NPC, its voice, its
 * GM details and its notes land in the playset -- and dismisses
 * the lore proposal, adding nothing. After a reload both cards
 * still show their saved states, applied and dismissed.
 *
 * The fake model server stands in as in the playset builder spec:
 * the spec points the stack's functions container at it over
 * `host.docker.internal` through the shared `GM_ASSISTANT_*`
 * settings the builder routes read, then restores the pristine
 * config, so the run never touches a real provider. Nothing here
 * may skip: setup throws without a running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4021);
const TEST_API_KEY = "sk-e2e-playset-builder-proposals-key-001";
const stamp = Date.now();
const playsetName = `E2E Playset Proposals ${stamp}`;

/**
 * Where the stack copy's env file is, anchored at `supabase/` beside
 * `e2e/` for a relative value, as in the other builder specs.
 */
function resolveEnvFile(value: string): string {
  if (isAbsolute(value)) {
    return value;
  }
  return resolve(dirname(__dirname), "supabase", basename(value));
}

test.describe("playset builder proposal cards", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let creator: E2EPerson;
  let playsetId = "";

  test.beforeAll(async () => {
    config = stackConfig();
    functionsBase = `${config.url.replace(/\/+$/, "")}/functions/v1`;
    const envFile = resolveEnvFile(process.env.ENV_FILE ?? ".env.live");
    const vars = readEnvFile(envFile);
    if ((vars.GM_ASSISTANT_ENDPOINT ?? "").trim() !== "") {
      throw new Error(
        "e2e: GM_ASSISTANT_ENDPOINT must be blank in the copy env file so the builder starts from the pristine stack"
      );
    }
    creator = await createPerson(config, "e2e-playset-builder-proposals");

    const playset = await creator.client
      .from("playsets")
      .insert({ name: playsetName, creator: creator.userId })
      .select("id")
      .single();
    if (playset.error || !playset.data) {
      throw new Error(
        `e2e: could not insert the playset: ${playset.error?.message}`
      );
    }
    playsetId = playset.data.id;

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
      if (playsetId) {
        await adminClient(config)
          .from("playsets")
          .delete()
          .eq("id", playsetId)
          .then(() => undefined, () => undefined);
      }
      if (creator) {
        await deletePerson(config, creator.userId).catch(() => undefined);
      }
    }
  });

  /** Opens this playset's builder as its creator. */
  async function openBuilder(page: Page) {
    await signInAs(page, config, creator, `/playsets/${playsetId}`);
    await page
      .getByRole("link", { name: `Open builder for ${playsetName}` })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/(playsets|adventures)/${playsetId}/builder$`)
    );
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
  }

  /** How many of this playset's proposal messages carry the given state. */
  async function proposalStateCount(
    state: string,
    itemName: string
  ): Promise<number> {
    const { data: conversations, error: conversationsError } =
      await creator.client
        .from("builder_conversations")
        .select("id")
        .eq("playset_id", playsetId);
    if (conversationsError) {
      throw new Error(
        `e2e: could not read builder conversations: ${conversationsError.message}`
      );
    }
    const conversationIds = (conversations ?? []).map(
      (row) => (row as { id: string }).id
    );
    if (conversationIds.length === 0) {
      return 0;
    }
    const { data, error } = await creator.client
      .from("builder_messages")
      .select("proposal,proposal_state")
      .eq("proposal_state", state)
      .in("conversation_id", conversationIds);
    if (error) {
      throw new Error(
        `e2e: could not read builder messages: ${error.message}`
      );
    }
    return (data ?? []).filter((row) =>
      JSON.stringify((row as { proposal: unknown }).proposal).includes(
        itemName
      )
    ).length;
  }

  test("the creator applies a proposed NPC and dismisses a proposed lore entry; both states survive a reload", async ({
    page,
  }) => {
    await openBuilder(page);

    // The stand-in proposes an NPC (voice, GM details, both notes)
    // and a lore entry: one reply, two cards.
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    fake.chunks = ["Here are two proposals."];
    fake.toolCalls = [
      {
        index: 0,
        name: "propose_playset_item",
        arguments: {
          kind: "npc",
          name: "Miri Tidewalker",
          voice: "Low and quick",
          gmDetails: { goal: "Get the ferry running" },
          notes: {
            public: "Ask for Miri at the tide gate.",
            gmOnly: "She owes the harbormaster.",
          },
        },
      },
      {
        index: 1,
        name: "propose_playset_item",
        arguments: {
          kind: "lore",
          name: "The Drowned Bell",
          notes: { public: "A bell beneath the harbour." },
        },
      },
    ];

    await page
      .getByPlaceholder(/Ask the builder/)
      .fill("propose an NPC and a lore entry");
    await page.getByRole("button", { name: "Send to builder" }).click();

    const npcCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "Miri Tidewalker" });
    await expect(npcCard).toBeVisible();
    await expect(
      npcCard.getByRole("button", { name: "Apply proposal" })
    ).toBeVisible();

    const loreCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "The Drowned Bell" });
    await expect(loreCard).toBeVisible();

    // One reply carrying two proposals reads as one message: its
    // text shows once, with both cards under it.
    await expect(
      page.getByText("Here are two proposals.", { exact: true })
    ).toHaveCount(1);

    // Applying the NPC card writes the NPC into the playset and
    // marks the proposal applied in the same step.
    await npcCard.getByRole("button", { name: "Apply proposal" }).click();
    await expect(npcCard).toContainText("Applied");
    await expect
      .poll(() => proposalStateCount("applied", "Miri Tidewalker"), {
        timeout: 30_000,
      })
      .toBeGreaterThan(0);
    await expect
      .poll(
        async () => {
          const { data, error } = await creator.client
            .from("playset_npcs")
            .select("id")
            .eq("playset_id", playsetId)
            .eq("name", "Miri Tidewalker");
          if (error) {
            throw new Error(
              `e2e: could not read the playset NPCs: ${error.message}`
            );
          }
          return data?.length ?? 0;
        },
        { timeout: 30_000 }
      )
      .toBe(1);

    // Dismissing the lore card saves only the dismissed state;
    // nothing is added to the playset.
    await loreCard.getByRole("button", { name: "Dismiss proposal" }).click();
    await expect(loreCard).toContainText("Dismissed");
    await expect
      .poll(() => proposalStateCount("dismissed", "The Drowned Bell"), {
        timeout: 30_000,
      })
      .toBeGreaterThan(0);
    const { data: loreRows, error: loreError } = await creator.client
      .from("playset_lore")
      .select("id")
      .eq("playset_id", playsetId)
      .eq("name", "The Drowned Bell");
    if (loreError) {
      throw new Error(`e2e: could not read the playset lore: ${loreError.message}`);
    }
    expect(loreRows).toEqual([]);

    // The playset page now shows the NPC with its voice, GM
    // details and notes, and no lore entry.
    await signInAs(page, config, creator, `/playsets/${playsetId}`);
    await expect(
      page.getByRole("heading", { name: "NPCs", exact: true })
    ).toBeVisible();
    await expect(page.getByText("Miri Tidewalker")).toBeVisible();
    await expect(page.getByText("Low and quick")).toBeVisible();
    await expect(page.getByText("Get the ferry running")).toBeVisible();
    await expect(
      page.getByText("Ask for Miri at the tide gate.")
    ).toBeVisible();
    await expect(page.getByText("She owes the harbormaster.")).toBeVisible();
    await expect(page.getByText("The Drowned Bell")).toHaveCount(0);
    await expect(page.getByText("No lore yet.")).toBeVisible();

    // Back in the builder after a reload, both cards still show
    // their saved states with no buttons offered.
    await openBuilder(page);
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    const reloadedNpcCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "Miri Tidewalker" });
    await expect(reloadedNpcCard).toContainText("Applied");
    await expect(
      reloadedNpcCard.getByRole("button", { name: "Apply proposal" })
    ).toHaveCount(0);
    const reloadedLoreCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "The Drowned Bell" });
    await expect(reloadedLoreCard).toContainText("Dismissed");
    await expect(
      reloadedLoreCard.getByRole("button", { name: "Dismiss proposal" })
    ).toHaveCount(0);
    await expect(
      page.getByText("Here are two proposals.", { exact: true })
    ).toHaveCount(1);
  });
});
