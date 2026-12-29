import { test, expect } from "./test";
import type { Page } from "@playwright/test";
import {
  adminClient,
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { expectCollapseOpenAfter } from "./collapse";
import { layoutCheck } from "./layoutCheck";

/**
 * A ruleset's page (spec #707, ticket #726): /rulesets and the
 * ruleset's id shows, to anyone signed in, a built-in, config-file or
 * user ruleset's moves by category, oracle tables and assets by
 * collection (three tabs, each with its count), its stats and condition
 * meters, and its settings as sentences. Copy asks for a name, filled in
 * as "Copy of <name>", makes the copy and opens its page. Nothing on the
 * page rolls. An unknown id shows a plain not-found state. On a phone
 * the shared layout check passes with Copy as the main action.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

test.describe("a ruleset's page", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  const copyIds: string[] = [];
  const stamp = Date.now();

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-ruleset-page");
  });

  test.afterAll(async () => {
    for (const id of copyIds) {
      await adminClient(config).from("rulesets").delete().eq("id", id);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  const tab = (page: Page, name: string) =>
    page.getByRole("tab", { name: new RegExp(`^${name} \\(\\d+\\)$`) });

  /** The number in a tab's label, "Moves (12)" being 12. */
  async function countOf(page: Page, name: string): Promise<number> {
    const label = (await tab(page, name).textContent()) ?? "";
    return Number(/\((\d+)\)/.exec(label)?.[1]);
  }

  /** A move or oracle collection's header: a button that opens a section. */
  const header = (page: Page, name: string) =>
    page
      .getByRole("button", { name, exact: true })
      .and(page.locator("[aria-controls]"));

  async function openHeader(page: Page, name: string) {
    const control = header(page, name);
    await control.evaluate((element) =>
      element.scrollIntoView({ block: "center" })
    );
    await control.click();
    await expectCollapseOpenAfter(control.locator("xpath=.."));
  }

  async function readTheStatsAndSettings(page: Page) {
    await expect(
      page.getByRole("heading", {
        name: "Stats and condition meters",
        exact: true,
      })
    ).toBeVisible();
    await expect(page.locator("dt", { hasText: /^edge$/i })).toBeVisible();
    await expect(page.locator("dt", { hasText: /^health$/i })).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Settings", exact: true })
    ).toBeVisible();
  }

  test("Ironsworn's page shows its content by category and collection, and its settings in words", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/rulesets/classic");

    await expect(
      page.getByRole("heading", { name: "Ironsworn", level: 1, exact: true })
    ).toBeVisible();
    await expect(page.getByText("Built-in", { exact: true })).toBeVisible();
    await expect(
      page
        .locator("#main-content")
        .getByRole("link", { name: "Rulesets", exact: true })
    ).toBeVisible();

    // Three tabs, each with its count.
    expect(await countOf(page, "Moves")).toBeGreaterThan(0);
    expect(await countOf(page, "Oracle tables")).toBeGreaterThan(0);
    expect(await countOf(page, "Assets")).toBeGreaterThan(0);

    // Moves sit under their categories, each opening in place to its text.
    await expect(tab(page, "Moves")).toHaveAttribute("aria-selected", "true");
    await openHeader(page, "Adventure Moves");
    const faceDanger = page
      .getByRole("button", { name: "Face Danger", exact: true })
      .and(page.locator("[aria-controls]"));
    await faceDanger.click();
    await expect(
      page.getByText("When you attempt something risky")
    ).toBeVisible();

    // Oracle tables by collection.
    await tab(page, "Oracle tables").click();
    await expect(header(page, "Action and Theme Oracles")).toBeVisible();

    // Assets by collection, as cards.
    await tab(page, "Assets").click();
    await expect(
      page.getByRole("heading", { name: "Path Assets", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Companion Assets", exact: true })
    ).toBeVisible();

    await readTheStatsAndSettings(page);
    await expect(
      page.getByText(
        "Momentum burn: on; momentum runs from −6 to 10 and starts at 2"
      )
    ).toBeVisible();
    await expect(
      page.getByText(
        "Starting progress tracks: Combat, Vow and Journey"
      )
    ).toBeVisible();
    await expect(page.getByText("Action total cap: an action total is capped at 10")).toBeVisible();
    // Words, never raw values.
    await expect(
      page.getByRole("region", { name: "Settings" })
    ).not.toContainText(/[{}"]/);
  });

  test("nothing on the page rolls", async ({ page }) => {
    await signInAs(page, config, gm, "/rulesets/classic");
    await expect(tab(page, "Moves")).toBeVisible();

    await openHeader(page, "Fate Moves");
    const payThePrice = page
      .getByRole("button", { name: "Pay the Price", exact: true })
      .and(page.locator("[aria-controls]"));
    await payThePrice.evaluate((element) =>
      element.scrollIntoView({ block: "center" })
    );
    await payThePrice.click();
    await expectCollapseOpenAfter(payThePrice.locator("xpath=.."));

    await expect(page.locator('[data-testid="CasinoIcon"]')).toHaveCount(0);
    await tab(page, "Oracle tables").click();
    await expect(
      page.getByRole("button", {
        name: /^(Almost Certain|Likely|Unlikely|Small Chance|50\/50)$/,
      })
    ).toHaveCount(0);
    await expect(page.locator('[data-testid="CasinoIcon"]')).toHaveCount(0);
  });

  test("Starforged's page shows the same sections", async ({ page }) => {
    await signInAs(page, config, gm, "/rulesets/starforged");

    await expect(
      page.getByRole("heading", { name: "Starforged", level: 1, exact: true })
    ).toBeVisible();
    expect(await countOf(page, "Moves")).toBeGreaterThan(0);
    expect(await countOf(page, "Oracle tables")).toBeGreaterThan(0);
    expect(await countOf(page, "Assets")).toBeGreaterThan(0);
    await expect(header(page, "Adventure Moves")).toBeVisible();
    await tab(page, "Assets").click();
    await expect(
      page.getByRole("heading", { name: "Command Vehicle Assets", exact: true })
    ).toBeVisible();
    await expect(
      page.getByText(
        "Starting progress tracks: Combat, Vow, Expedition, Connection and Scene Challenge"
      )
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Settings", exact: true })
    ).toBeVisible();
  });

  test("a config-file ruleset's page shows its own settings in words", async ({
    page,
  }) => {
    const { data, error } = await gm.client
      .from("rulesets")
      .select("id")
      .eq("name", "Frontier Ruleset")
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not find the Frontier ruleset: ${error?.message}`);
    }
    await signInAs(page, config, gm, `/rulesets/${data.id}`);

    await expect(
      page.getByRole("heading", {
        name: "Frontier Ruleset",
        level: 1,
        exact: true,
      })
    ).toBeVisible();
    await expect(page.getByText("Config file", { exact: true })).toBeVisible();
    await expect(header(page, "Frontier Moves")).toBeVisible();
    await expect(
      page.getByText("Action total cap: an action total is capped at 12")
    ).toBeVisible();
    await expect(
      page.getByText(
        "Momentum burn: on; momentum runs from −4 to 8 and starts at 1; a burn also lifts on a tie; negative momentum does not cancel a die"
      )
    ).toBeVisible();
    await expect(
      page.getByText("Starting progress tracks: Oath, Trail and Peril")
    ).toBeVisible();
    await expect(
      page.getByText(
        "Journey prompt: on; every 2 hexes the party travels, it is asked to roll Swear an oath"
      )
    ).toBeVisible();
  });

  test("Copy asks for a name and opens the copy's page, a user ruleset's page with the same sections", async ({
    page,
  }) => {
    const chosenName = `Hearth rules ${stamp}`;
    await signInAs(page, config, gm, "/rulesets/classic");
    const ironswornMoves = await (async () => {
      await expect(tab(page, "Moves")).toBeVisible();
      return countOf(page, "Moves");
    })();

    await page.getByRole("button", { name: "Copy", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const nameField = dialog.getByRole("textbox", { name: "New ruleset name" });
    await expect(nameField).toHaveValue("Copy of Ironsworn");
    await nameField.fill(chosenName);
    await dialog.getByRole("button", { name: "Copy", exact: true }).click();

    await expect(page).toHaveURL(/\/rulesets\/[0-9a-f-]{36}$/);
    const copyId = new URL(page.url()).pathname.split("/").pop() ?? "";
    copyIds.push(copyId);
    await expect(
      page.getByRole("heading", { name: chosenName, level: 1, exact: true })
    ).toBeVisible();
    await expect(page.getByText("Copy of Ironsworn", { exact: true })).toBeVisible();

    // The saved row carries the chosen name and points back at its source.
    const { data: row } = await gm.client
      .from("rulesets")
      .select("name,creator,copied_from")
      .eq("id", copyId)
      .single();
    expect(row).toEqual({
      name: chosenName,
      creator: gm.userId,
      copied_from: "classic",
    });

    // A user ruleset reads like a built-in one, and its creator also sees
    // Open builder.
    await expect(tab(page, "Moves")).toBeVisible();
    expect(await countOf(page, "Moves")).toBe(ironswornMoves);
    expect(await countOf(page, "Oracle tables")).toBeGreaterThan(0);
    expect(await countOf(page, "Assets")).toBeGreaterThan(0);
    await readTheStatsAndSettings(page);
    await expect(
      page.getByRole("link", { name: "Open builder", exact: true })
    ).toHaveAttribute("href", `/rulesets/${copyId}/builder`);
  });

  test("an unknown id shows a plain not-found state with a link to Rulesets", async ({
    page,
  }) => {
    await signInAs(page, config, gm, `/rulesets/${crypto.randomUUID()}`);

    await expect(
      page.getByRole("heading", { name: "Ruleset not found", exact: true })
    ).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(0);
    await page
      .locator("#main-content")
      .getByRole("link", { name: "Rulesets", exact: true })
      .click();
    await expect(page).toHaveURL(/\/rulesets$/);
  });

  test("on a phone the header stacks, the tabs span the width and the layout check passes with Copy as the main action", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, gm, "/rulesets/classic");

    const copy = page.getByRole("button", { name: "Copy", exact: true });
    await expect(copy).toBeVisible();
    await expect(tab(page, "Moves")).toBeVisible();
    await expect(tab(page, "Assets")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Settings", exact: true })
    ).toBeVisible();

    // The primary spans the width and is in view on load.
    const viewport = page.viewportSize()!;
    await expect
      .poll(() => copy.evaluate((el) => el.getBoundingClientRect().width))
      .toBeGreaterThan(viewport.width - 64);
    await expect
      .poll(() => copy.evaluate((el) => el.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(viewport.height);

    // The three tabs fit with no scrolling, side by side.
    const tablist = page.getByRole("tablist");
    const fits = await tablist.evaluate((list) => {
      const scroller = list.parentElement!;
      return scroller.scrollWidth <= scroller.clientWidth + 1;
    });
    expect(fits).toBe(true);
    const tabBoxes = await page.getByRole("tab").evaluateAll((tabs) =>
      tabs.map((el) => {
        const rect = el.getBoundingClientRect();
        return { left: rect.left, right: rect.right, top: rect.top };
      })
    );
    expect(tabBoxes).toHaveLength(3);
    expect(new Set(tabBoxes.map((rect) => Math.round(rect.top))).size).toBe(1);
    for (const rect of tabBoxes) {
      expect(rect.left).toBeGreaterThanOrEqual(0);
      expect(rect.right).toBeLessThanOrEqual(viewport.width);
    }

    await layoutCheck(page, copy);
  });

  test("on a desktop the layout check passes without its touch-size part", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, gm, "/rulesets/classic");

    const copy = page.getByRole("button", { name: "Copy", exact: true });
    await expect(copy).toBeVisible();
    await expect(tab(page, "Moves")).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Settings", exact: true })
    ).toBeVisible();

    await layoutCheck(page, copy, { touchSize: false });
  });
});
