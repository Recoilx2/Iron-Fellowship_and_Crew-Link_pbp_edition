import type { Locator, Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { layoutCheck } from "./layoutCheck";

/**
 * The phone base for setup screens (ticket #722, spec #707): one theme
 * rule makes controls at least 44 px each way at phone widths, but only
 * on pages whose frame carries the setup flag (the campaign screen does
 * not); the page frame pads the card's top; and the shared layout check
 * in e2e/layoutCheck.ts fails on a page that breaks the phone rules.
 *
 * The layout-check tests run on pages built here with setContent, so
 * they need no stack. The page tests need a running stack copy and throw
 * without one; nothing here may skip.
 */

const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1440, height: 900 };

const CARD = ".MuiContainer-root.MuiPaper-root";
const FIRST_CONTROL =
  "button:visible, a[href]:visible, input:visible, textarea:visible, select:visible";

async function heightOf(locator: Locator): Promise<number> {
  return locator.evaluate((el) => el.getBoundingClientRect().height);
}

async function topOf(locator: Locator): Promise<number> {
  return locator.evaluate((el) => el.getBoundingClientRect().top);
}

test.describe("the shared layout check", () => {
  test.use({ viewport: PHONE });

  const clean = `
    <main>
      <h1 id="title">Rulesets</h1>
      <p>Read <a href="#guide">the guide</a> before you start.</p>
      <label for="name" id="name-label">Name</label>
      <input id="name" type="text" />
      <label id="remember" style="display:inline-flex;align-items:center;gap:8px;min-height:44px;min-width:44px">
        <input type="checkbox" /> Remember me
      </label>
      <ul style="list-style:none;padding:0;margin:0">
        <li><a href="#one" style="display:inline-block;min-height:44px;min-width:44px">One</a></li>
      </ul>
      <button id="go" style="min-height:44px;min-width:44px">Go</button>
    </main>`;

  async function mainAction(page: Page, html: string) {
    await page.setContent(html);
    return page.locator("#go");
  }

  test("passes a page that breaks none of the rules", async ({ page }) => {
    const go = await mainAction(page, clean);
    await layoutCheck(page, go);
  });

  test("fails a page that scrolls sideways", async ({ page }) => {
    const go = await mainAction(
      page,
      `${clean}<div style="width:900px;height:10px"></div>`
    );
    await expect(layoutCheck(page, go)).rejects.toThrow(
      /scrolls sideways: \d+ px wide in a 390 px viewport/
    );
  });

  test("fails a 30 px button, naming it", async ({ page }) => {
    const go = await mainAction(
      page,
      `${clean}<button id="small" style="height:30px;min-width:44px">Tiny</button>`
    );
    await expect(layoutCheck(page, go)).rejects.toThrow(
      /control <button#small> "Tiny" is \d+(\.\d)? x 30 px/
    );
  });

  test("fails a standalone link under 44 px but not one in running text", async ({
    page,
  }) => {
    const go = await mainAction(
      page,
      `${clean}<div><a id="plain" href="#plain" style="display:inline-block;height:20px">Plain</a></div>`
    );
    await expect(layoutCheck(page, go)).rejects.toThrow(
      /control <a#plain> "Plain" is/
    );
  });

  test("fails a standalone link-button under 44 px but not one in running text", async ({
    page,
  }) => {
    // A Datasworn reference in asset text renders as a link-button
    // (MUI Link as a button, #739): in running text it is a link, not
    // a touch control; standing alone it must meet the size.
    const inText = await mainAction(
      page,
      `${clean}<p>When you <button id="ref" class="MuiLink-root" style="display:inline;height:20px">Face Death</button>, roll.</p>`
    );
    await layoutCheck(page, inText);

    // The inline-paragraph shape asset text actually uses (#739):
    // the text sits beside the link inside an inline element, and
    // the block ancestor holds only that element.
    const inInlineText = await mainAction(
      page,
      `${clean}<div><span>When you <button id="ref" class="MuiLink-root" style="display:inline;height:20px">Face Death</button>, roll.</span></div>`
    );
    await layoutCheck(page, inInlineText);

    const alone = await mainAction(
      page,
      `${clean}<div><button id="ref" class="MuiLink-root" style="height:20px">Face Death</button></div>`
    );
    await expect(layoutCheck(page, alone)).rejects.toThrow(
      /control <button#ref> "Face Death" is/
    );
  });

  test("ignores a disabled control under 44 px but fails the same enabled one", async ({
    page,
  }) => {
    // A disabled control cannot be tapped, so it is not a touch
    // target: the read-only asset track segments on the ruleset
    // page's assets tab are 28px radios nobody can operate (#739).
    const disabled = await mainAction(
      page,
      `${clean}<button id="off" disabled style="height:20px">Off</button>
       <label><input id="off-radio" type="radio" disabled /> Off radio</label>`
    );
    await layoutCheck(page, disabled);

    const enabled = await mainAction(
      page,
      `${clean}<button id="off" style="height:20px">Off</button>`
    );
    await expect(layoutCheck(page, enabled)).rejects.toThrow(
      /control <button#off> "Off" is/
    );
  });

  test("fails a clipped heading, naming it", async ({ page }) => {
    const go = await mainAction(
      page,
      `${clean}<h2 id="cut" style="width:80px;overflow:hidden;white-space:nowrap">A long heading that is cut off</h2>`
    );
    await expect(layoutCheck(page, go)).rejects.toThrow(
      /text <h2#cut> "A long heading that is cut off" is clipped/
    );
  });

  test("fails a heading that overlaps its neighbour", async ({ page }) => {
    const go = await mainAction(
      page,
      `${clean}<div style="position:relative;height:60px">
        <h3 id="first" style="position:absolute;top:0;margin:0">First heading</h3>
        <h3 id="second" style="position:absolute;top:4px;margin:0">Second heading</h3>
      </div>`
    );
    await expect(layoutCheck(page, go)).rejects.toThrow(
      /text <h3#first> "First heading" overlaps <h3#second>/
    );
  });

  test("lets a fixed bar sit over page text but still fails text overlapping a control in the page", async ({
    page,
  }) => {
    const go = await mainAction(
      page,
      `${clean}<h2 id="under" style="position:absolute;top:790px;margin:0">Under the bar</h2>
       <nav style="position:fixed;bottom:0;left:0;right:0;height:60px">
         <a href="#home" style="display:inline-block;min-height:44px;min-width:44px">Home</a>
       </nav>`
    );
    await layoutCheck(page, go);

    const overlapped = await mainAction(
      page,
      `${clean}<h2 id="under" style="position:absolute;top:600px;margin:0">Under the button</h2>
       <button id="over" style="position:absolute;top:600px;min-height:44px;min-width:44px">Over</button>`
    );
    await expect(layoutCheck(page, overlapped)).rejects.toThrow(
      /text <h2#under> "Under the button" overlaps <button#over>/
    );
  });

  test("ignores a page control covered by an open dialog, but still fails overlap inside it", async ({
    page,
  }) => {
    // The covered page's button shares the dialog title's coordinates
    // (#737): behind the backdrop it is not seen over the title.
    const covered = await mainAction(
      page,
      `${clean}
       <button id="under-dialog" style="position:absolute;top:600px;left:0;min-height:44px;min-width:44px">Menu</button>
       <div role="dialog" style="position:absolute;top:0;left:0;right:0;height:700px">
         <h2 id="dialog-title" style="position:absolute;top:600px;left:0;margin:0">Add move</h2>
       </div>`
    );
    await layoutCheck(page, covered);

    const overlapped = await mainAction(
      page,
      `${clean}
       <div role="dialog" style="position:absolute;top:0;left:0;right:0;height:700px">
         <h2 id="dialog-title" style="position:absolute;top:600px;left:0;margin:0">Add move</h2>
         <button id="over-title" style="position:absolute;top:600px;left:0;min-height:44px;min-width:44px">Over</button>
       </div>`
    );
    await expect(layoutCheck(page, overlapped)).rejects.toThrow(
      /text <h2#dialog-title> "Add move" overlaps <button#over-title>/
    );
  });

  test("ignores a small control covered by an open dialog but fails one inside it", async ({
    page,
  }) => {
    // The covered page's controls are behind the backdrop (#739, the
    // phone asset form over the assets tab): their size is the page's
    // own check when no dialog is open, not the form's.
    const covered = await mainAction(
      page,
      `${clean}
       <button id="under-dialog" style="height:20px">Menu</button>
       <div role="dialog" style="position:absolute;top:0;left:0;right:0;height:700px">
         <h2>Add asset</h2>
       </div>`
    );
    await layoutCheck(page, covered);

    const inside = await mainAction(
      page,
      `${clean}
       <div role="dialog" style="position:absolute;top:0;left:0;right:0;height:700px">
         <button id="tiny-in-dialog" style="height:20px">Tiny</button>
       </div>`
    );
    await expect(layoutCheck(page, inside)).rejects.toThrow(
      /control <button#tiny-in-dialog> "Tiny" is/
    );
  });

  test("ignores a heading clipped by its scroll box where it meets the bar below", async ({
    page,
  }) => {
    // The heading straddles the scroll box's bottom edge, so its raw
    // rect reaches into the sibling bar below; painting is clipped
    // at the box edge and nothing is seen over the bar (#739).
    const go = await mainAction(
      page,
      `${clean}
       <div style="position:relative;height:300px">
         <div style="position:absolute;top:200px;height:100px;overflow-y:auto">
           <div style="height:85px"></div>
           <h2 id="straddle" style="margin:0">Abilities</h2>
         </div>
         <button id="bar" style="position:absolute;top:300px;left:0;min-height:44px;min-width:44px">Cancel</button>
       </div>`
    );
    await layoutCheck(page, go);

    // A heading visibly overlapping a control inside the same scroll
    // box still fails: only the clipped-off part is discounted.
    const overlapped = await mainAction(
      page,
      `${clean}
       <div style="position:relative;height:200px;overflow-y:auto">
         <h2 id="inside" style="position:absolute;top:0;left:0;margin:0">Abilities</h2>
         <button id="over" style="position:absolute;top:4px;left:0;min-height:44px;min-width:44px">Cancel</button>
       </div>`
    );
    await expect(layoutCheck(page, overlapped)).rejects.toThrow(
      /text <h2#inside> "Abilities" overlaps <button#over>/
    );
  });

  test("fails a main action that is not in view on load", async ({ page }) => {
    await page.setContent(
      `${clean.replace('<button id="go"', '<button id="far-away"')}
       <div style="height:2000px"></div>
       <button id="go" style="min-height:44px;min-width:44px">Go</button>`
    );
    await expect(layoutCheck(page, page.locator("#go"))).rejects.toThrow(
      /main action <button#go> "Go" is not in view without scrolling/
    );
  });

  test("the touch-size option turns only that part off", async ({ page }) => {
    const small = `${clean}<button style="height:30px">Tiny</button>`;
    const go = await mainAction(page, small);
    await expect(layoutCheck(page, go)).rejects.toThrow(/under 44 px/);
    await layoutCheck(page, go, { touchSize: false });

    const wide = await mainAction(
      page,
      `${small}<div style="width:900px;height:10px"></div>`
    );
    await expect(
      layoutCheck(page, wide, { touchSize: false })
    ).rejects.toThrow(/scrolls sideways/);
  });
});

test.describe("the phone base on the live pages", () => {
  let config: StackConfig;
  let person: E2EPerson;
  let campaignId: string;

  test.beforeAll(async () => {
    config = stackConfig();
    person = await createPerson(config, "e2e-phone-base");
    campaignId = await createCampaignAs(
      person,
      `E2E Phone Base ${Date.now()}`
    );
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (person) {
      await deletePerson(config, person.userId).catch(() => {});
    }
  });

  async function visibleButtonHeights(page: Page): Promise<number[]> {
    return page.evaluate(() =>
      Array.from(
        document.querySelectorAll(".MuiButton-root, .MuiIconButton-root")
      )
        .filter(
          (el) =>
            (el as HTMLElement).checkVisibility({ checkVisibilityCSS: true }) &&
            el.getBoundingClientRect().height > 0
        )
        .map((el) => el.getBoundingClientRect().height)
    );
  }

  test("on the Rulesets page a phone button is at least 44 px and a desktop button keeps its size", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, person, "/rulesets");
    await expect(
      page.getByRole("button", { name: "Import as new ruleset" })
    ).toBeVisible();
    // Row actions collapse into one more menu per row on a phone (#729),
    // so the row's own buttons are not on the screen; its more button is.
    await expect(page.getByRole("button", { name: /^Copy / })).toHaveCount(0);
    const more = page.getByRole("button", { name: /^More actions for / }).first();
    await expect(more).toBeVisible();
    await expect(page.locator("body")).toHaveClass(/setup-screen/);

    const phoneHeights = await visibleButtonHeights(page);
    expect(phoneHeights.length).toBeGreaterThan(1);
    for (const height of phoneHeights) {
      expect(height).toBeGreaterThanOrEqual(44);
    }
    // The collapsed actions keep the phone size inside the menu.
    await more.click();
    const menuCopy = page.getByRole("menuitem", { name: /^Copy / }).first();
    await expect(menuCopy).toBeVisible();
    await expect.poll(() => heightOf(menuCopy)).toBeGreaterThanOrEqual(44);
    await page.keyboard.press("Escape");

    await page.setViewportSize(DESKTOP);
    await expect(page.locator("body")).toHaveClass(/setup-screen/);
    // A small outlined button, 30.75 px tall at its desktop size.
    const desktopCopy = page.getByRole("button", { name: /^Copy / }).first();
    await expect.poll(() => heightOf(desktopCopy)).toBeLessThan(40);
  });

  test("the campaign screen's body has no setup-screen class and its controls keep their size", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, person, campaignUrl(campaignId));
    const firstButton = page.locator(".MuiButton-root:visible").first();
    await expect(firstButton).toBeVisible();

    await expect(page.locator("body")).not.toHaveClass(/setup-screen/);
    const minHeight = await firstButton.evaluate(
      (el) => getComputedStyle(el).minHeight
    );
    expect(minHeight).not.toBe("44px");
  });

  for (const [name, path] of [
    ["Rulesets", "/rulesets"],
    ["Adventures", "/playsets"],
  ] as const) {
    for (const [sizeName, size] of [
      ["phone", PHONE],
      ["desktop", DESKTOP],
    ] as const) {
      test(`on the ${name} page at ${sizeName} width the first control clears the card's top edge`, async ({
        page,
      }) => {
        await page.setViewportSize(size);
        await signInAs(page, config, person, path);
        const card = page.locator(CARD).first();
        const first = card.locator(FIRST_CONTROL).first();
        await expect(first).toBeVisible();

        // The frame pads the card's top by 16 px.
        await expect
          .poll(async () => (await topOf(first)) - (await topOf(card)))
          .toBeGreaterThanOrEqual(15.5);
      });
    }
  }
});
