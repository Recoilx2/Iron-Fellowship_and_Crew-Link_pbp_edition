import { test, expect } from "./test";
import {
  adminClient,
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { startStandIn } from "./standIn";
import { layoutCheck } from "./layoutCheck";

/**
 * A ruleset's creator manages it from its page (spec #707, ticket #736):
 * a pencil beside the title renames it in place (a plain name update),
 * the header carries Open builder and Export, and a History panel lists
 * the ruleset's recorded changes in words with Undo. Nobody else sees the
 * pencil or the history. A change applied the way the builder applies one
 * (the creator-only apply function) shows in both the builder's history
 * and the page's, and Undo on the page reverts it. On a phone and on a
 * desktop the shared layout check passes with Open builder as the main
 * action.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };
const stamp = Date.now();

const SOURCE = {
  title: "E2E manage",
  url: "https://example.com/e2e-manage",
  license: "https://creativecommons.org/licenses/by/4.0",
  date: "2026-11-27",
  authors: [{ name: "E2E" }],
};

type MoveObject = Record<string, unknown>;

function moveObject(key: string, name: string): MoveObject {
  return {
    _id: `move:e2e_manage/sea_moves/${key}`,
    type: "move",
    roll_type: "no_roll",
    name,
    _source: SOURCE,
    text: `When you ${name.toLowerCase()}, take a breath.`,
    trigger: { text: `When you ${name.toLowerCase()}`, conditions: [] },
    allow_momentum_burn: false,
    outcomes: null,
  };
}

/** A small valid Datasworn ruleset with one category and the given moves. */
function packageWithMoves(title: string, moves: Record<string, MoveObject>) {
  return {
    _id: "e2e_manage",
    type: "ruleset",
    datasworn_version: "0.3.0",
    title,
    url: SOURCE.url,
    license: SOURCE.license,
    date: SOURCE.date,
    authors: SOURCE.authors,
    rules: {
      stats: {},
      condition_meters: {},
      special_tracks: {},
      impacts: {},
      tags: {},
    },
    oracles: {},
    moves: {
      sea_moves: {
        _id: "move_category:e2e_manage/sea_moves",
        type: "move_category",
        name: "Sea moves",
        _source: SOURCE,
        contents: moves,
        collections: {},
      },
    },
    assets: {},
  };
}

test.describe("a ruleset's creator manages it from its page", () => {
  let config: StackConfig;
  let standIn: Awaited<ReturnType<typeof startStandIn>> | null = null;
  let creator: E2EPerson;
  let other: E2EPerson;
  const rulesetIds: string[] = [];

  test.beforeAll(async () => {
    // The builder and the assistant panel ask the model server for its
    // models on load; holding the shared stand-in keeps that answer
    // from another spec's script (#1380).
    standIn = await startStandIn("ruleset-page-manage.spec.ts");
    config = stackConfig();
    creator = await createPerson(config, "e2e-manage-creator");
    other = await createPerson(config, "e2e-manage-other");
  });

  test.afterAll(async () => {
    await standIn?.close().catch(() => undefined);
    for (const id of rulesetIds) {
      await adminClient(config).from("rulesets").delete().eq("id", id);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (other) {
      await deletePerson(config, other.userId).catch(() => {});
    }
  });

  async function createRuleset(name: string): Promise<string> {
    const { data, error } = await creator.client
      .from("rulesets")
      .insert({
        name,
        creator: creator.userId,
        source: "user",
        content: packageWithMoves(name, {
          cast_off: moveObject("cast_off", "Cast Off"),
        }),
        settings: {},
      })
      .select("id")
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not make a ruleset: ${error?.message}`);
    }
    rulesetIds.push(data.id as string);
    return data.id as string;
  }

  /**
   * Applies "add the move Read the Tides" the way the builder's Apply
   * does: the creator's own session calls the apply function with the
   * content the change makes, the change and the updated_at it was
   * computed from.
   */
  async function addReadTheTides(rulesetId: string, name: string) {
    const { data: row, error: readError } = await creator.client
      .from("rulesets")
      .select("updated_at")
      .eq("id", rulesetId)
      .single();
    if (readError || !row) {
      throw new Error(`e2e: could not read the ruleset: ${readError?.message}`);
    }
    const object = moveObject("read_the_tides", "Read the Tides");
    const { error } = await creator.client.rpc("apply_ruleset_change", {
      p_ruleset_id: rulesetId,
      p_content: packageWithMoves(name, {
        cast_off: moveObject("cast_off", "Cast Off"),
        read_the_tides: object,
      }),
      p_settings: {},
      p_change: {
        kind: "move",
        operation: "add",
        targetId: object._id,
        parentId: "move_category:e2e_manage/sea_moves",
        object,
      },
      p_before: null,
      p_after: object,
      p_expected_updated_at: (row as { updated_at: string }).updated_at,
      p_undo_of: null,
      p_proposal_message_id: null,
    });
    if (error) {
      throw new Error(`e2e: could not apply the change: ${error.message}`);
    }
  }

  const pencil = (page: import("@playwright/test").Page) =>
    page.getByRole("button", { name: "Rename ruleset", exact: true });
  const movesTab = (page: import("@playwright/test").Page, count: number) =>
    page.getByRole("tab", { name: `Moves (${count})`, exact: true });

  test("renames from the pencil; the page and the Rulesets list show the new name, and another user sees no pencil", async ({
    page,
  }) => {
    const name = `Saltmere rules ${stamp}`;
    const renamed = `${name} v2`;
    const rulesetId = await createRuleset(name);
    await signInAs(page, config, creator, `/rulesets/${rulesetId}`);

    await expect(
      page.getByRole("heading", { name, level: 1, exact: true })
    ).toBeVisible();
    await pencil(page).click();
    const field = page.getByRole("textbox", { name: "Ruleset name" });
    await expect(field).toHaveValue(name);
    await field.fill(renamed);
    await page.getByRole("button", { name: "Save", exact: true }).click();

    await expect(
      page.getByRole("heading", { name: renamed, level: 1, exact: true })
    ).toBeVisible();
    await expect(field).toHaveCount(0);

    // A plain name update: the row's content and settings are untouched
    // and no change was recorded.
    const { data } = await creator.client
      .from("rulesets")
      .select("name,content,settings")
      .eq("id", rulesetId)
      .single();
    expect((data as { name: string }).name).toBe(renamed);
    expect(
      (data as { content: { moves: Record<string, unknown> } }).content.moves
    ).toHaveProperty("sea_moves");
    const { data: changes } = await creator.client
      .from("ruleset_changes")
      .select("id")
      .eq("ruleset_id", rulesetId);
    expect(changes ?? []).toHaveLength(0);

    await page
      .locator("#main-content")
      .getByRole("link", { name: "Rulesets", exact: true })
      .click();
    await expect(page).toHaveURL(/\/rulesets$/);
    await expect(page.getByText(renamed, { exact: true })).toBeVisible();

    await signInAs(page, config, other, `/rulesets/${rulesetId}`);
    await expect(
      page.getByRole("heading", { name: renamed, level: 1, exact: true })
    ).toBeVisible();
    await expect(pencil(page)).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "History", exact: true })
    ).toHaveCount(0);
  });

  test("a change applied the way the builder applies one shows in the page's history, and Undo there reverts it", async ({
    page,
  }) => {
    const name = `Hearth rules ${stamp}`;
    const rulesetId = await createRuleset(name);
    await addReadTheTides(rulesetId, name);

    await signInAs(page, config, creator, `/rulesets/${rulesetId}`);
    await expect(movesTab(page, 2)).toBeVisible();
    const history = page.getByRole("region", { name: "History" });
    const entry = history.getByRole("listitem").filter({
      hasText: "Added the move Read the Tides",
    });
    await expect(entry).toBeVisible();
    await expect(entry).toContainText("You");

    await entry.getByRole("button", { name: "Undo Read the Tides" }).click();

    // Reverted at once, with no reload: the tab count falls, and the
    // entry keeps its note and offers no Undo.
    await expect(movesTab(page, 1)).toBeVisible();
    await expect(entry).toContainText("Undone");
    await expect(
      history.getByRole("button", { name: "Undo Read the Tides" })
    ).toHaveCount(0);

    // The builder shows the same entries.
    await page.getByRole("link", { name: "Open builder", exact: true }).click();
    const applied = page.getByRole("region", { name: "Applied changes" });
    await expect(
      applied.getByText("Added the move Read the Tides")
    ).toBeVisible();
    await expect(applied.getByText("Undone")).toBeVisible();
  });

  test("on a phone the header buttons wrap and the layout check passes with Open builder as the main action", async ({
    page,
  }) => {
    const rulesetId = await createRuleset(`Phone rules ${stamp}`);
    await page.setViewportSize(PHONE);
    await signInAs(page, config, creator, `/rulesets/${rulesetId}`);

    const openBuilder = page.getByRole("link", {
      name: "Open builder",
      exact: true,
    });
    await expect(openBuilder).toBeVisible();
    await expect(movesTab(page, 1)).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "History", exact: true })
    ).toBeVisible();
    // The header's buttons span the width, one to a row.
    const viewport = page.viewportSize()!;
    await expect
      .poll(() => openBuilder.evaluate((el) => el.getBoundingClientRect().width))
      .toBeGreaterThan(viewport.width - 64);
    await layoutCheck(page, openBuilder);
  });

  test("on a desktop the layout check passes without its touch-size part", async ({
    page,
  }) => {
    const rulesetId = await createRuleset(`Desk rules ${stamp}`);
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, creator, `/rulesets/${rulesetId}`);

    const openBuilder = page.getByRole("link", {
      name: "Open builder",
      exact: true,
    });
    await expect(openBuilder).toBeVisible();
    await expect(movesTab(page, 1)).toBeVisible();
    await layoutCheck(page, openBuilder, { touchSize: false });
  });
});
