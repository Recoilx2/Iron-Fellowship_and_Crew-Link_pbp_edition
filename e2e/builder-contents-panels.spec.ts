import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import { signInAs } from "./fixtures";
import { copyRulesetKeepingNameAndGetId } from "./rulesetCopyHelper";
import { layoutCheck } from "./layoutCheck";
import { fakeAssistantSpec } from "./fakeAssistantSpec";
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
  const setupState = fakeAssistantSpec({
    personTag: "e2e-builder-contents-panels",
    port: FAKE_PORT,
    apiKey: TEST_API_KEY,
    adventureName,
  });

  /** Opens this adventure's builder as its creator. */
  async function openAdventureBuilder(page: Page) {
    await signInAs(
      page,
      setupState.config,
      setupState.creator,
      `/adventures/${setupState.playsetId}/builder`
    );
    await expect(page).toHaveURL(
      new RegExp(`/adventures/${setupState.playsetId}/builder$`)
    );
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
  }

  /** Copies Starforged as the creator, opens the copy's builder, and records the copy's id. */
  async function copyAndOpenRulesetBuilder(page: Page) {
    await signInAs(page, setupState.config, setupState.creator, "/rulesets");
    await expect(
      page.getByRole("heading", { name: "Starforged", exact: true })
    ).toBeVisible();
    setupState.copyId = await copyRulesetKeepingNameAndGetId(
      page,
      setupState.creator,
      "Starforged"
    );
    await signInAs(
      page,
      setupState.config,
      setupState.creator,
      `/rulesets/${setupState.copyId}/builder`
    );
    await expect(page).toHaveURL(
      new RegExp(`/rulesets/${setupState.copyId}/builder$`)
    );
    await expect(
      page.getByRole("heading", { name: "Conversation", exact: true })
    ).toBeVisible();
  }

  /** The current copy's content JSON, read back from the database. */
  async function readCopyContentText(): Promise<string> {
    const { data, error } = await setupState.creator.client
      .from("rulesets")
      .select("content")
      .eq("id", setupState.copyId)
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
    ).toHaveAttribute("href", `/adventures/${setupState.playsetId}`);

    await panel.getByRole("button", { name: "People (2)" }).click();
    await expect(panel.getByText("Harbour master Ilse")).toBeVisible();
    await expect(panel.getByText("Old Tam")).toBeVisible();

    // The stand-in proposes a new person; applying its card lands
    // the person in the adventure and the panel follows at once.
    if (!setupState.fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    setupState.fake.chunks = ["Here is a person for the coast."];
    setupState.fake.toolCalls = [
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
    const { data, error } = await setupState.creator.client
      .from("rulesets")
      .select("content")
      .eq("id", setupState.copyId)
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
    if (!setupState.fake) {
      throw new Error("e2e: stand-in model server is not running");
    }
    setupState.fake.chunks = ["Here is a move for the summary."];
    setupState.fake.toolCalls = [{ index: 0, arguments: moveChange }];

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
