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
import { layoutCheck } from "./layoutCheck";

/**
 * New ruleset and Copy on the Rulesets page ask for a name (spec #707,
 * ticket #735), so a ruleset never stays "Copy of Ironsworn": New ruleset
 * asks which ruleset to start from and a name, Copy on a row asks for a
 * name filled in as "Copy of <name>", and either opens the new ruleset's
 * page. At 390x844 New ruleset is in view on load and the shared layout
 * check passes; at 1440x900 it passes without its touch-size part.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

test.describe("new ruleset and copy on the rulesets page", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  const copyIds: string[] = [];
  const stamp = Date.now();

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-rulesets-new-and-copy");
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

  /** Records the id of the ruleset the page just opened, for cleanup. */
  function rememberOpenedRuleset(page: Page): void {
    copyIds.push(new URL(page.url()).pathname.split("/").pop() ?? "");
  }

  test("New ruleset starts from Starforged, takes a name and lands on the new ruleset's page showing Starforged's moves", async ({
    page,
  }) => {
    const name = `Saltmere rules ${stamp}`;
    await page.setViewportSize(DESKTOP);

    // Starforged's own move count, to compare the new ruleset against.
    await signInAs(page, config, gm, "/rulesets/starforged");
    await expect(tab(page, "Moves")).toBeVisible();
    const starforgedMoves = await countOf(page, "Moves");
    expect(starforgedMoves).toBeGreaterThan(0);

    await page.goto("/rulesets");
    await page.getByRole("button", { name: "New ruleset", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();

    // Every ruleset the page lists, grouped, as whole-row choices.
    await expect(dialog.getByText("Start from", { exact: true })).toBeVisible();
    await expect(
      dialog.getByRole("group", { name: "Built-in", exact: true })
    ).toBeVisible();
    await expect(dialog.getByRole("radio", { name: "Ironsworn", exact: true })).toBeVisible();

    // Create waits for a name, and a name of only spaces is refused.
    const create = dialog.getByRole("button", { name: "Create", exact: true });
    await expect(create).toBeDisabled();
    await dialog.getByRole("radio", { name: "Starforged", exact: true }).check();
    const nameField = dialog.getByRole("textbox", { name: "Ruleset name" });
    await nameField.fill("   ");
    await expect(create).toBeDisabled();
    await nameField.fill(name);
    await expect(create).toBeEnabled();
    await create.click();

    await expect(page).toHaveURL(/\/rulesets\/[0-9a-f-]{36}$/);
    rememberOpenedRuleset(page);
    await expect(
      page.getByRole("heading", { name, level: 1, exact: true })
    ).toBeVisible();
    await expect(tab(page, "Moves")).toBeVisible();
    expect(await countOf(page, "Moves")).toBe(starforgedMoves);
    await expect(
      page.getByText("Copy of Starforged", { exact: true })
    ).toBeVisible();
  });

  test("Copy on Ironsworn's row asks for a name filled in as Copy of Ironsworn, and opens the renamed copy's page", async ({
    page,
  }) => {
    const name = `Hearth rules ${stamp}`;
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, gm, "/rulesets");

    await page.getByRole("button", { name: "Copy Ironsworn", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const nameField = dialog.getByRole("textbox", { name: "New ruleset name" });
    await expect(nameField).toHaveValue("Copy of Ironsworn");
    await nameField.fill(name);
    await dialog.getByRole("button", { name: "Copy", exact: true }).click();

    await expect(page).toHaveURL(/\/rulesets\/[0-9a-f-]{36}$/);
    rememberOpenedRuleset(page);
    await expect(
      page.getByRole("heading", { name, level: 1, exact: true })
    ).toBeVisible();
    await expect(tab(page, "Moves")).toBeVisible();
    expect(await countOf(page, "Moves")).toBeGreaterThan(0);
  });

  test("at 390x844 New ruleset is in view on load, the layout check passes and the dialog fills the screen", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, gm, "/rulesets");

    const newRuleset = page.getByRole("button", {
      name: "New ruleset",
      exact: true,
    });
    await expect(newRuleset).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Import as new ruleset" })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Rulesets", level: 1, exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Built-in rulesets", exact: true })
    ).toBeVisible();

    await layoutCheck(page, newRuleset);

    // The dialog is full screen, with Create still in view.
    await newRuleset.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const paper = await dialog.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    });
    expect(paper.width).toBeGreaterThanOrEqual(PHONE.width - 1);
    expect(paper.height).toBeGreaterThanOrEqual(PHONE.height - 1);
    const create = dialog.getByRole("button", { name: "Create", exact: true });
    await expect
      .poll(() => create.evaluate((el) => el.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(PHONE.height);
    const widths = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(widths.document).toBeLessThanOrEqual(widths.viewport);
  });

  test("at 1440x900 the layout check passes without its touch-size part", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, gm, "/rulesets");

    const newRuleset = page.getByRole("button", {
      name: "New ruleset",
      exact: true,
    });
    await expect(newRuleset).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Built-in rulesets", exact: true })
    ).toBeVisible();

    await layoutCheck(page, newRuleset, { touchSize: false });
  });
});
