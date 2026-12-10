import { test, expect } from "@playwright/test";
import {
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * The example config-file ruleset joins the catalogue instead of replacing
 * the base (spec #247, ticket #291): the stack template mounts it in the
 * default rulesets config, the `migrate` service writes its catalogue row
 * at stack start, so it appears in the create-campaign picker, and a
 * campaign using it plays by its moves while the site itself keeps the
 * shipped Ironsworn ruleset. Nothing here writes the ruleset's row or
 * serves its file itself: both come from the running stack.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

test.describe("config-file ruleset in the catalogue", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let campaignId = "";
  const campaignName = `E2E Config File ${Date.now()}`;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-config-file-gm");
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("creates a campaign with the Frontier ruleset and sees its moves", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/campaigns");

    await page.getByRole("button", { name: "Create a Campaign" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Campaign Name", { exact: true }).fill(campaignName);
    // Co-op makes the founder a GM, so the moves sidebar is shown.
    await dialog.getByRole("button", { name: "Co-op" }).click();

    const ruleset = dialog.getByLabel("Ruleset");
    await ruleset.click();
    await page
      .getByRole("option", { name: "Frontier Ruleset", exact: true })
      .click();

    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page).toHaveURL(/\/campaigns\/[^/]+$/);
    await expect(page.getByRole("heading", { name: campaignName })).toBeVisible();
    // The campaign page adds ?tab=chat to the URL; the id is its last segment.
    campaignId = new URL(page.url()).pathname.split("/").pop() ?? "";
    expect(campaignId).not.toBe("");

    // The campaign plays by the config-file ruleset: its move is in the
    // sidebar, an Ironsworn move is not, and opening the move shows its text.
    const filter = page.getByRole("textbox", { name: "Filter Moves" });
    await filter.fill("Swear a Frontier Oath");
    const move = page.getByRole("button", {
      name: "Swear a Frontier Oath",
      exact: true,
    });
    await expect(move).toBeVisible();
    await filter.fill("Undertake a Journey");
    await expect(
      page.getByRole("button", { name: "Undertake a Journey", exact: true }),
    ).toHaveCount(0);
    await filter.fill("Swear a Frontier Oath");
    await move.click();
    // The filtered sidebar already shows the move's text, so opening the
    // move renders it a second time in its dialog: assert there.
    const moveDialog = page.getByRole("dialog");
    await expect(moveDialog).toBeVisible();
    await expect(
      moveDialog.getByText(
        "When you swear a frontier oath, write down what you will not yield.",
      ),
    ).toBeVisible();
  });
});
