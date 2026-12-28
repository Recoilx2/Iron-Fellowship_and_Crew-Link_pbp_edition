import { test, expect } from "./test";
import type { Page } from "@playwright/test";
import {
  createPerson,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { layoutCheck } from "./layoutCheck";

/**
 * The phone menu drawer (ticket #764, spec #707): below the theme's sm
 * breakpoint the bottom bar is gone. A "Main menu" button at the left of
 * the top bar opens a drawer listing the main-menu items, so each is two
 * taps away at most; the drawer closes on choosing an item, on its close
 * button, on a tap outside and on Escape, and focus returns to the menu
 * button. At desktop widths the rail shows as today and there is no menu
 * button. With the drawer open the shared layout check passes, its first
 * item as the main action.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

const SIGNED_IN_ITEMS = [
  ["Characters", "/characters"],
  ["Campaigns", "/campaigns"],
  ["Worlds", "/worlds"],
  // The homebrew list page is retired (#729): its address forwards to the
  // Rulesets page, so the Homebrew item lands there until the main-menu
  // ticket removes the item.
  ["Homebrew", "/rulesets"],
  ["Rules", "/rules"],
] as const;

test.describe("the phone menu drawer", () => {
  let config: StackConfig;
  let person: E2EPerson;

  test.beforeAll(async () => {
    config = stackConfig();
    person = await createPerson(config, "e2e-phone-menu-drawer");
  });

  test.afterAll(async () => {
    if (person) {
      await deletePerson(config, person.userId).catch(() => {});
    }
  });

  const menuButton = (page: Page) =>
    page.getByRole("button", { name: "Main menu", exact: true });
  const drawer = (page: Page) =>
    page.getByRole("navigation", { name: "Main menu", exact: true });

  test("at 390x844 there is no bottom bar and every main-menu item is two taps away", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, person, "/characters");

    // No bottom bar: no short, full-width fixed element is anchored to the
    // bottom edge of the viewport. (Full-height fixed elements like the
    // theme's background canvas are not bars.)
    const bottomBar = await page.evaluate(() => {
      const viewportHeight = window.innerHeight;
      const viewportWidth = window.innerWidth;
      const describe = (el: Element): string => {
        const text = (el.textContent ?? "").trim().replace(/\s+/g, " ");
        const label = el.getAttribute("aria-label");
        const named = label ?? text;
        return `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}>${
          named ? ` "${named.slice(0, 40)}"` : ""
        }`;
      };
      for (const el of Array.from(document.querySelectorAll("body *"))) {
        if (getComputedStyle(el).position !== "fixed") {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (
          rect.height > 0 &&
          rect.height < viewportHeight / 2 &&
          rect.width >= viewportWidth - 1 &&
          Math.abs(rect.bottom - viewportHeight) <= 1
        ) {
          return describe(el);
        }
      }
      return null;
    });
    expect(bottomBar).toBeNull();

    // The main-menu links are not on the page until the drawer opens.
    await expect(
      page.getByRole("link", { name: "Rules", exact: true })
    ).toHaveCount(0);

    // Two taps per item: Main menu, then the item.
    for (const [name, path] of SIGNED_IN_ITEMS) {
      await menuButton(page).click();
      const openDrawer = drawer(page);
      await expect(openDrawer).toBeVisible();
      await openDrawer.getByRole("link", { name, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      // Choosing the item closed the drawer.
      await expect(openDrawer).toHaveCount(0);
    }
  });

  test("Escape closes the drawer and focus returns to Main menu", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, person, "/characters");

    await menuButton(page).click();
    await expect(drawer(page)).toBeVisible();

    await page.keyboard.press("Escape");

    await expect(drawer(page)).toHaveCount(0);
    await expect(menuButton(page)).toBeFocused();
  });

  test("the close button closes the drawer and a tap outside it does too", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, person, "/characters");

    await menuButton(page).click();
    await expect(drawer(page)).toBeVisible();
    await page.getByRole("button", { name: "Close menu" }).click();
    await expect(drawer(page)).toHaveCount(0);
    await expect(menuButton(page)).toBeFocused();

    await menuButton(page).click();
    await expect(drawer(page)).toBeVisible();
    // A tap outside the drawer lands on the backdrop over the page.
    await page.mouse.click(370, 400);
    await expect(drawer(page)).toHaveCount(0);
    await expect(menuButton(page)).toBeFocused();
  });

  test("at 1440x900 the rail shows as today and there is no menu button", async ({
    page,
  }) => {
    await page.setViewportSize(DESKTOP);
    await signInAs(page, config, person, "/characters");

    await expect(menuButton(page)).toHaveCount(0);
    // The rail carries the main-menu items as today.
    await expect(
      page.getByRole("link", { name: "Rules", exact: true }).first()
    ).toBeVisible();
    await expect(drawer(page)).toHaveCount(0);
  });

  test("the shared layout check passes with the drawer open at 390x844, its first item the main action", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    // A setup screen that passes the layout check at phone width on its
    // own (e2e/ruleset-page.spec.ts), so the drawer is what is under test.
    await signInAs(page, config, person, "/rulesets/classic");

    await menuButton(page).click();
    const openDrawer = drawer(page);
    await expect(openDrawer).toBeVisible();

    const firstItem = openDrawer.getByRole("link", {
      name: "Characters",
      exact: true,
    });
    await expect(firstItem).toBeVisible();
    // The drawer slides in from the left; the layout check measures
    // geometry, so wait for the slide to finish (left reaches 0).
    await expect
      .poll(() => firstItem.evaluate((el) => el.getBoundingClientRect().left))
      .toBeGreaterThanOrEqual(0);
    await layoutCheck(page, firstItem);
  });
});
