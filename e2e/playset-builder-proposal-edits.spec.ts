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
 * Editing a playset proposal before applying it (#381, spec #250):
 * the creator opens the builder for a playset, the stand-in model
 * proposes an NPC with `propose_playset_item` (#378), and the
 * creator edits the proposed NPC's name on its card. After a
 * reload the card still shows the edited name -- the edit was
 * saved on the proposal -- and applying it adds the edited NPC to
 * the playset, not the original.
 *
 * The fake model server stands in as in the other playset builder
 * specs: the spec points the stack's functions container at it over
 * `host.docker.internal` through the shared `GM_ASSISTANT_*`
 * settings the builder routes read, then restores the pristine
 * config, so the run never touches a real provider. Nothing here
 * may skip: setup throws without a running stack copy.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4023);
const TEST_API_KEY = "sk-e2e-playset-builder-proposal-edits-key-001";
const stamp = Date.now();
const playsetName = `E2E Playset Proposal Edits ${stamp}`;
const proposedName = "Miri Tidewalker";
const editedName = "Miri of the Tide Gate";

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

test.describe("editing a playset builder proposal", () => {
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
    creator = await createPerson(config, "e2e-playset-builder-proposal-edits");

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

  /** How many of this playset's NPCs carry the given name. */
  async function npcCount(name: string): Promise<number> {
    const { data, error } = await creator.client
      .from("playset_npcs")
      .select("id")
      .eq("playset_id", playsetId)
      .eq("name", name);
    if (error) {
      throw new Error(
        `e2e: could not read the playset NPCs: ${error.message}`
      );
    }
    return data?.length ?? 0;
  }

  test("the creator edits a proposed NPC's name, reloads, applies it, and the playset shows the edited name", async ({
    page,
  }) => {
    await openBuilder(page);

    // The stand-in proposes an NPC; its card offers Edit beside
    // Apply and Dismiss while pending.
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    fake.chunks = ["Here is a proposal."];
    fake.toolCalls = [
      {
        index: 0,
        name: "propose_playset_item",
        arguments: {
          kind: "npc",
          name: proposedName,
          voice: "Low and quick",
        },
      },
    ];

    await page
      .getByPlaceholder(/Ask the builder/)
      .fill("propose an NPC");
    await page.getByRole("button", { name: "Send to builder" }).click();

    // The one proposal card on the page; unfiltered by name, so it
    // still resolves after the edit replaces the proposed name.
    const card = page.getByRole("region", { name: "Builder proposal" });
    await expect(card).toBeVisible();
    await expect(
      card.getByRole("button", { name: "Apply proposal" })
    ).toBeVisible();

    // Editing the name and saving shows the edited version on the
    // card at once, in place of the original.
    await card.getByRole("button", { name: "Edit proposal" }).click();
    await card.getByRole("textbox", { name: "Name" }).fill(editedName);
    await card
      .getByRole("button", { name: "Save edited proposal" })
      .click();
    await expect(card).toContainText(editedName);
    await expect(card).not.toContainText(proposedName);
    await expect(
      card.getByRole("button", { name: "Apply proposal" })
    ).toBeVisible();

    // After a reload the card still shows the edited version: the
    // edit was saved on the proposal, not held only on screen.
    await page.reload();
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
    const reloadedCard = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: editedName });
    await expect(reloadedCard).toBeVisible();
    await expect(reloadedCard).not.toContainText(proposedName);

    // Applying writes the edited NPC into the playset: the edited
    // name lands, the original never does.
    await reloadedCard
      .getByRole("button", { name: "Apply proposal" })
      .click();
    await expect(reloadedCard).toContainText("Applied");
    await expect.poll(() => npcCount(editedName), { timeout: 30_000 }).toBe(1);
    await expect.poll(() => npcCount(proposedName), { timeout: 30_000 }).toBe(0);

    // The playset page shows the edited NPC.
    await signInAs(page, config, creator, `/playsets/${playsetId}`);
    await expect(
      page.getByRole("heading", { name: "NPCs", exact: true })
    ).toBeVisible();
    await expect(page.getByText(editedName)).toBeVisible();
    await expect(page.getByText(proposedName)).toHaveCount(0);
  });
});
