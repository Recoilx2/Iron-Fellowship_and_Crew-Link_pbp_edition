import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  adminClient,
  createPerson,
  deletePerson,
  resolveEnvFile,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { copyRulesetKeepingNameAndGetId } from "./rulesetCopyHelper";
import { layoutCheck } from "./layoutCheck";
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
import { asRecord as asRec } from "../src/pages/Rulesets/RulesetBuilderPage/asRecord";

/**
 * The builder's side panels (#752, spec #707): the adventure builder
 * shows what the adventure holds beside the conversation, read-only,
 * and a proposal applied in the conversation lands its new item in
 * the panel without a reload; the ruleset builder's summary shows
 * each kind with its count expanding to its names, the settings in
 * words, and the shared history, where Undo reverts a change. Both
 * builders pass the shared layout check at desktop size (without
 * the touch-size part) and at phone size with the message box as
 * the main action.
 *
 * The stand-in model server stands in as in the other builder
 * specs: the spec points the stack's functions container at it over
 * `host.docker.internal` through the shared `GM_ASSISTANT_*`
 * settings the builder routes read, then restores the pristine
 * config, so the run never touches a real provider. Nothing here
 * may skip: setup throws without a running stack copy. The copy's
 * name is fixed by the copy flow, so stale copies are cleared
 * first, as in the other builder specs.
 */

const FAKE_PORT = Number(process.env.E2E_FAKE_LLM_PORT ?? 4029);
const TEST_API_KEY = "sk-e2e-builder-contents-panels-key-001";
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const stamp = Date.now();
const adventureName = `E2E Contents Adventure ${stamp}`;

test.describe("the builder side panels", () => {
  let config: StackConfig;
  let functionsBase: string;
  let target: ComposeTarget | null = null;
  let configured = false;
  let fake: FakeAssistantUpstream | null = null;
  let creator: E2EPerson;
  let playsetId = "";
  let copyId = "";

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
    await adminClient(config)
      .from("rulesets")
      .delete()
      .eq("name", "Copy of Starforged");
    creator = await createPerson(config, "e2e-builder-contents-panels");

    const playset = await creator.client
      .from("playsets")
      .insert({ name: adventureName, creator: creator.userId })
      .select("id")
      .single();
    if (playset.error || !playset.data) {
      throw new Error(
        `e2e: could not insert the playset: ${playset.error?.message}`
      );
    }
    playsetId = playset.data.id;

    for (const name of ["Harbour master Ilse", "Old Tam"]) {
      const npc = await creator.client.from("playset_npcs").insert({
        playset_id: playsetId,
        name,
        shared_with_players: false,
        image_filenames: [],
      });
      if (npc.error) {
        throw new Error(`e2e: could not insert the NPC: ${npc.error.message}`);
      }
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
      if (playsetId) {
        await adminClient(config)
          .from("playsets")
          .delete()
          .eq("id", playsetId)
          .then(() => undefined, () => undefined);
      }
      await adminClient(config)
        .from("rulesets")
        .delete()
        .eq("name", "Copy of Starforged")
        .then(() => undefined, () => undefined);
      if (creator) {
        await deletePerson(config, creator.userId).catch(() => undefined);
      }
    }
  });

  // Each ruleset test's copy goes afterwards (cascading to its
  // conversations), so the fixed copy name holds one copy at a time.
  test.afterEach(async () => {
    if (!copyId) {
      return;
    }
    const id = copyId;
    copyId = "";
    await adminClient(config)
      .from("rulesets")
      .delete()
      .eq("id", id)
      .then(
        () => undefined,
        () => undefined
      );
  });

  /** Opens this adventure's builder as its creator. */
  async function openAdventureBuilder(page: Page) {
    await signInAs(page, config, creator, `/adventures/${playsetId}/builder`);
    await expect(page).toHaveURL(
      new RegExp(`/adventures/${playsetId}/builder$`)
    );
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
  }

  /** Copies Starforged as the creator, opens the copy's builder, and records the copy's id. */
  async function copyAndOpenRulesetBuilder(page: Page) {
    await signInAs(page, config, creator, "/rulesets");
    await expect(
      page.getByRole("heading", { name: "Starforged", exact: true })
    ).toBeVisible();
    copyId = await copyRulesetKeepingNameAndGetId(page, creator, "Starforged");
    await signInAs(page, config, creator, `/rulesets/${copyId}/builder`);
    await expect(page).toHaveURL(new RegExp(`/rulesets/${copyId}/builder$`));
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
  }

  /** The current copy's content JSON, read back from the database. */
  async function readCopyContentText(): Promise<string> {
    const { data, error } = await creator.client
      .from("rulesets")
      .select("content")
      .eq("id", copyId)
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not read the copy row: ${error?.message}`);
    }
    return JSON.stringify((data as { content: unknown }).content);
  }

  type Rec = Record<string, unknown>;

  /** One real action-roll move and the category holding it, searched nested. */
  function findMove(
    section: unknown
  ): { parentId: string; object: Rec } | null {
    for (const nodeValue of Object.values(asRec(section) ?? {})) {
      const node = asRec(nodeValue);
      const parentId = node?._id;
      const contents = asRec(node?.contents);
      if (node && contents && typeof parentId === "string") {
        for (const entry of Object.values(contents)) {
          const object = asRec(entry);
          if (
            object?.type === "move" &&
            object.roll_type === "action_roll"
          ) {
            return { parentId, object };
          }
        }
      }
      const nested = findMove(node?.collections);
      if (nested) {
        return nested;
      }
    }
    return null;
  }

  /** The count a panel row's label carries: "Moves (38)" reads 38. */
  function countIn(label: string): number {
    const match = /\((\d+)\)\s*$/.exec(label.trim());
    if (!match) {
      throw new Error(`e2e: no count in the row label "${label}"`);
    }
    return Number(match[1]);
  }

  test("the adventure panel lists what the adventure holds, and a landed proposal's item appears in it", async ({
    page,
  }) => {
    await openAdventureBuilder(page);

    const panel = page.getByRole("region", { name: "Adventure contents" });
    await expect(panel).toBeVisible();
    await expect(panel.getByRole("button", { name: "People (2)" })).toBeVisible();
    await expect(
      panel.getByRole("link", { name: `Open ${adventureName}` })
    ).toHaveAttribute("href", `/adventures/${playsetId}`);

    await panel.getByRole("button", { name: "People (2)" }).click();
    await expect(panel.getByText("Harbour master Ilse")).toBeVisible();
    await expect(panel.getByText("Old Tam")).toBeVisible();

    // The stand-in proposes a new person; applying its card lands
    // the person in the adventure and the panel follows at once.
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    fake.chunks = ["Here is a person for the coast."];
    fake.toolCalls = [
      {
        index: 0,
        name: "propose_playset_item",
        arguments: {
          kind: "npc",
          name: "Miri Tidewalker",
          voice: "Low and quick",
          notes: { public: "Ask for Miri at the tide gate." },
        },
      },
    ];
    await page
      .getByPlaceholder(/Ask the builder/)
      .fill("propose a person named Miri Tidewalker");
    await page.getByRole("button", { name: "Send to builder" }).click();

    const card = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "Miri Tidewalker" });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Apply proposal" }).click();
    await expect(card).toContainText("Applied");

    // The People row stayed expanded, so the new name shows in it
    // as soon as the count moves.
    await expect(
      panel.getByRole("button", { name: "People (3)" })
    ).toBeVisible();
    await expect(panel.getByText("Miri Tidewalker")).toBeVisible();
  });

  test("the ruleset summary expands Moves to their names, and Undo in its history reverts a change", async ({
    page,
  }) => {
    await copyAndOpenRulesetBuilder(page);

    const summary = page.getByRole("region", { name: "Ruleset view" });
    await expect(summary).toBeVisible();

    // The Moves row reads its count and expands to the moves' names:
    // a real move's name from the copy's own content.
    const { data, error } = await creator.client
      .from("rulesets")
      .select("content")
      .eq("id", copyId)
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not read the copy row: ${error?.message}`);
    }
    const content = (data as { content: unknown }).content;
    const found = findMove(asRec(content)?.moves);
    if (!found) {
      throw new Error("e2e: no action-roll move in the copy");
    }
    const movesButton = summary.getByRole("button", { name: /^Moves \(\d+\)$/ });
    await expect(movesButton).toBeVisible();
    const movesBefore = countIn(await movesButton.textContent().then((t) => t ?? ""));
    await movesButton.click();
    await expect(
      summary.getByText(String(found.object.name))
    ).toBeVisible();

    // The stand-in proposes a cloned move; applying it raises the
    // summary's count and names it, and Undo in the history reverts
    // both the ruleset and the count.
    const object = JSON.parse(JSON.stringify(found.object)) as Rec;
    object._id = `${String(found.object._id)}_e2e752`;
    object.name = "Undoable contents move";
    const moveChange = {
      kind: "move",
      operation: "add",
      targetId: String(object._id),
      parentId: found.parentId,
      object,
    };
    if (!fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    fake.chunks = ["Here is a move for the summary."];
    fake.toolCalls = [{ index: 0, arguments: moveChange }];

    await page
      .getByPlaceholder(/Ask the builder/)
      .fill("propose a move to undo from the summary");
    await page.getByRole("button", { name: "Send to builder" }).click();

    const card = page
      .getByRole("region", { name: "Builder proposal" })
      .filter({ hasText: "Undoable contents move" });
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Apply proposal" }).click();
    await expect(card).toContainText("Applied");

    const movesAfterButton = summary.getByRole("button", {
      name: `Moves (${movesBefore + 1})`,
    });
    await expect(movesAfterButton).toBeVisible();
    await expect(
      summary.getByText("Undoable contents move").first()
    ).toBeVisible();

    await summary
      .getByRole("button", { name: "Undo Undoable contents move" })
      .click();
    await expect(summary).toContainText("Undone");
    await expect
      .poll(
        async () =>
          (await readCopyContentText()).includes(moveChange.targetId),
        { timeout: 30_000 }
      )
      .toBe(false);
    await expect(
      summary.getByRole("button", { name: `Moves (${movesBefore})` })
    ).toBeVisible();
  });

  test("both builders pass the layout check at desktop and phone sizes, the message box as the phone's main action", async ({
    page,
  }) => {
    await openAdventureBuilder(page);
    const adventureMessageBox = page.getByPlaceholder(/Ask the builder/);
    await expect(adventureMessageBox).toBeVisible();

    await page.setViewportSize(DESKTOP);
    await layoutCheck(page, adventureMessageBox, { touchSize: false });

    await page.setViewportSize(PHONE);
    await layoutCheck(page, adventureMessageBox);

    // The copy takes the desktop width: at phone width the Copy
    // button collapses into the row's menu on the Rulesets page,
    // and only the layout checks below belong at phone size.
    await page.setViewportSize(DESKTOP);
    await copyAndOpenRulesetBuilder(page);
    const rulesetMessageBox = page.getByPlaceholder(/Ask the builder/);
    await expect(rulesetMessageBox).toBeVisible();

    await page.setViewportSize(DESKTOP);
    await layoutCheck(page, rulesetMessageBox, { touchSize: false });

    await page.setViewportSize(PHONE);
    await layoutCheck(page, rulesetMessageBox);
  });
});
