import { test, expect } from "./test";
import type { Locator, Page } from "@playwright/test";
import {
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * The main menu (ticket #750, spec #707): Campaigns first, then
 * Characters, Adventures, Rulesets, Rules and Worlds, with no Homebrew
 * item. The desktop rail and the phone drawer read one shared list, so
 * both list the same six items in the same order; each rail item opens
 * its page.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

const SIGNED_IN_ITEMS = [
  ["Campaigns", "/campaigns"],
  ["Characters", "/characters"],
  ["Adventures", "/adventures"],
  ["Rulesets", "/rulesets"],
  ["Rules", "/rules"],
  ["Worlds", "/worlds"],
] as const;

const ITEM_NAMES = SIGNED_IN_ITEMS.map(([name]) => name);

test.describe("the main menu", () => {
  let config: StackConfig;
  let person: E2EPerson;

  test.beforeAll(async () => {
    config = stackConfig();
    person = await createPerson(config, "e2e-main-menu");
  });

  test.afterAll(async () => {
    if (person) {
      await deletePerson(config, person.userId).catch(() => {});
    }
  });

  // The rail is the layout's first nav element; the phone drawer's nav
  // carries the "Main menu" label and is absent until it opens.
  const rail = (page: Page) => page.locator("nav").first();

  const linkLabels = async (scope: Locator) =>
    (await scope.getByRole("link").allTextContents()).map((text) =>
      text.trim().replace(/\s+/g, " ")
    );

  test("at 1440x900 the rail lists the six items in order and opens each one's page", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, person, "/characters");

    await expect(rail(page)).toBeVisible();
    // Sign-in restores asynchronously; while loading the menus show the
    // signed-out rows, so poll until the signed-in items settle.
    await expect.poll(() => linkLabels(rail(page))).toEqual(ITEM_NAMES);

    for (const [name, path] of SIGNED_IN_ITEMS) {
      await rail(page).getByRole("link", { name, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
    }
  });

  test("at 390x844 the drawer lists the same six items in the same order", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, person, "/characters");

    await page.getByRole("button", { name: "Main menu", exact: true }).click();
    const drawer = page.getByRole("navigation", {
      name: "Main menu",
      exact: true,
    });
    await expect(drawer).toBeVisible();
    await expect.poll(() => linkLabels(drawer)).toEqual(ITEM_NAMES);
    await expect(
      drawer.getByRole("link", { name: "Homebrew", exact: true })
    ).toHaveCount(0);

    await drawer.getByRole("link", { name: "Adventures", exact: true }).click();
    await expect(page).toHaveURL(/\/adventures$/);
  });
});
