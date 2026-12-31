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

/**
 * Expansions live on the Rulesets page (spec #707, ticket #729): New
 * expansion there opens the existing create expansion dialog and lands in
 * the new expansion's editor, a move added in that editor shows in a
 * campaign that turns the expansion on, the retired homebrew list address
 * forwards to /rulesets, and at 390x844 the panels stack with each row's
 * actions collapsed into one more menu so nothing sits off-screen.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const PHONE = { width: 390, height: 844 };

const PANELS = [
  "Your rulesets",
  "Built-in rulesets",
  "Other GMs' rulesets",
  "Expansions",
] as const;

test.describe("expansions on the rulesets page", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let campaignId = "";
  const stamp = Date.now();
  const expansionName = `E2E Rulesets Expansion ${stamp}`;
  const categoryName = `E2E Expansion Category ${stamp}`;
  const moveName = `E2E Expansion Move ${stamp}`;
  const campaignName = `E2E Rulesets Expansion Campaign ${stamp}`;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-rulesets-expansions");
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (gm) {
      // Deleting the person cascades to their collections and content.
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("makes an expansion with New expansion, adds a move in its editor, and a campaign that turns it on shows the move", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/rulesets");

    // The four panels, in order.
    for (const panel of PANELS) {
      await expect(
        page.getByRole("heading", { name: panel, exact: true })
      ).toBeVisible();
    }

    // New expansion opens the create expansion dialog, and creating lands
    // in the new expansion's editor.
    await page.getByRole("button", { name: "New expansion" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Collection Name").fill(expansionName);
    const createButton = dialog.getByRole("button", {
      name: "Create Expansion",
    });
    await expect(createButton).toBeEnabled();
    await createButton.click();
    await expect(page).toHaveURL(/\/homebrew\/[0-9a-f-]{36}(\?.*)?$/);
    await expect(
      page.getByRole("heading", { name: expansionName })
    ).toBeVisible();

    // Add a move in the editor: a category, then the move inside it.
    await page.getByRole("tab", { name: "Moves" }).click();
    await page.getByRole("button", { name: "Create Category" }).first().click();
    const categoryDialog = page.getByRole("dialog");
    await expect(categoryDialog).toBeVisible();
    await categoryDialog.getByLabel("Category Label").fill(categoryName);
    await categoryDialog.getByRole("button", { name: "Save" }).click();
    // The editor's preview sidebar also lists the new category as a
    // button once its listener lands, so click the category card by its
    // own class rather than by name.
    await page.locator(".MuiCardActionArea-root", { hasText: categoryName }).click();
    await page.getByRole("button", { name: "Create Move" }).first().click();
    const moveDialog = page.getByRole("dialog");
    await expect(moveDialog).toBeVisible();
    // The move form's name field.
    await moveDialog.getByLabel("Name", { exact: true }).fill(moveName);
    await moveDialog.getByRole("button", { name: "Save" }).click();
    // The save resolves only when the move is stored, and the dialog then
    // closes; the preview sidebar also lists the move inside a collapsed
    // accordion, so assert on a visible copy of the name.
    await expect(moveDialog).not.toBeVisible();
    await expect(
      page.getByText(moveName).filter({ visible: true }).first()
    ).toBeVisible();

    // The editor's back link returns to Rulesets, where the expansion is
    // listed under Expansions, opening its editor.
    await page
      .locator("#main-content")
      .getByRole("link", { name: "Rulesets", exact: true })
      .click();
    await expect(page).toHaveURL(/\/rulesets$/);
    await expect(
      page.getByRole("link", { name: expansionName, exact: true })
    ).toBeVisible();

    // A campaign that turns the expansion on shows its move.
    campaignId = await createCampaignAs(gm, campaignName, "co-op", "classic");
    await signInAs(page, config, gm, campaignUrl(campaignId));
    await expect(
      page.getByRole("heading", { name: campaignName })
    ).toBeVisible();
    await page.getByRole("button", { name: "Campaign Settings" }).click();
    await page.getByRole("menuitem", { name: "Expansions & Homebrew" }).click();
    const expansionsDialog = page.getByRole("dialog");
    await expect(expansionsDialog).toBeVisible();
    const toggle = expansionsDialog.getByRole("checkbox", {
      name: new RegExp(expansionName),
    });
    await expect(toggle).toBeVisible();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expansionsDialog.getByRole("button", { name: "Save Changes" }).click();
    await expect(expansionsDialog).not.toBeVisible();

    const filter = page.getByRole("textbox", { name: "Filter Moves" });
    await filter.fill(moveName);
    await expect(
      page.getByRole("button", { name: moveName, exact: true })
    ).toBeVisible();
  });

  test("the retired homebrew list address forwards to the Rulesets page", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/homebrew");

    await expect(page).toHaveURL(/\/rulesets$/);
    await expect(
      page.getByRole("heading", { name: "Rulesets", exact: true })
    ).toBeVisible();
    for (const panel of PANELS) {
      await expect(
        page.getByRole("heading", { name: panel, exact: true })
      ).toBeVisible();
    }
  });

  test("at 390x844 the panels stack, row actions collapse into one more menu per row, and controls are at least 44 px", async ({
    page,
  }) => {
    await page.setViewportSize(PHONE);
    await signInAs(page, config, gm, "/rulesets");

    for (const panel of PANELS) {
      await expect(
        page.getByRole("heading", { name: panel, exact: true })
      ).toBeVisible();
    }

    // Nothing is wider than the screen.
    const widths = await page.evaluate(() => ({
      document: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    }));
    expect(widths.document).toBeLessThanOrEqual(widths.viewport);

    // Row actions collapse into one more menu per row.
    await expect(
      page.getByRole("button", { name: "Copy Ironsworn" })
    ).toHaveCount(0);
    const more = page.getByRole("button", {
      name: "More actions for Ironsworn",
    });
    await expect(more).toBeVisible();
    await more.click();
    await expect(
      page.getByRole("menuitem", { name: "Copy Ironsworn" })
    ).toBeVisible();
    await page.keyboard.press("Escape");

    // Every visible button is at least 44 px each way.
    const buttons = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll(".MuiButton-root, .MuiIconButton-root")
      )
        .filter((el) =>
          (el as HTMLElement).checkVisibility({ checkVisibilityCSS: true })
        )
        .map((el) => {
          const rect = el.getBoundingClientRect();
          return { width: rect.width, height: rect.height };
        })
        .filter((rect) => rect.width > 0 && rect.height > 0)
    );
    expect(buttons.length).toBeGreaterThan(1);
    for (const rect of buttons) {
      expect(rect.height).toBeGreaterThanOrEqual(44);
      expect(rect.width).toBeGreaterThanOrEqual(44);
    }

    // A row's name link is a touch target too.
    const nameLink = await page
      .getByRole("link", { name: "Ironsworn", exact: true })
      .evaluate((el) => {
        const rect = el.getBoundingClientRect();
        return { width: rect.width, height: rect.height };
      });
    expect(nameLink.height).toBeGreaterThanOrEqual(44);
    expect(nameLink.width).toBeGreaterThanOrEqual(44);
  });
});
