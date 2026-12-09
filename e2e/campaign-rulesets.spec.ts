import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
import {
  campaignUrl,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * Two campaigns on one stack play different games (spec #247, ticket #284):
 * the create-campaign dialog's ruleset picker defaults to Ironsworn
 * (classic) and can pick Starforged, and each campaign page builds its
 * rules from its own ruleset — its sidebar moves and its characters' stats
 * follow the campaign, including opening one campaign after the other with
 * no reload.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

test.describe("campaign rulesets", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  const campaignIds: string[] = [];
  const stamp = Date.now();
  const starforgedName = `E2E Starforged ${stamp}`;
  const classicName = `E2E Ironsworn ${stamp}`;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-rulesets-gm");
  });

  test.afterAll(async () => {
    for (const campaignId of campaignIds) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  async function createCampaignViaDialog(
    page: Page,
    name: string,
    pickStarforged: boolean
  ): Promise<string> {
    await page.getByRole("button", { name: "Create a Campaign" }).first().click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Campaign Name", { exact: true }).fill(name);
    // Co-op makes the founder a GM, so the moves sidebar is shown.
    await dialog.getByRole("button", { name: "Co-op" }).click();

    const ruleset = dialog.getByLabel("Ruleset");
    if (pickStarforged) {
      await ruleset.click();
      await page
        .getByRole("option", { name: "Starforged", exact: true })
        .click();
    } else {
      // The picker starts on classic (#305).
      await expect(ruleset).toContainText("Ironsworn");
    }

    await dialog.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page).toHaveURL(/\/campaigns\/[^/]+$/);
    await expect(page.getByRole("heading", { name })).toBeVisible();
    // The campaign page adds ?tab=chat to the URL; the id is its last segment.
    return new URL(page.url()).pathname.split("/").pop() ?? "";
  }

  async function addCampaignCharacter(
    campaignId: string,
    name: string,
    rulesetId: string
  ): Promise<void> {
    // A character in a campaign carries that campaign's ruleset (#285):
    // the database refuses a mismatch, so the insert names the pick.
    const { error } = await gm.client.from("characters").insert({
      owner_id: gm.userId,
      name,
      campaign_id: campaignId,
      ruleset_id: rulesetId,
    });
    if (error) {
      throw new Error(`e2e: could not create campaign character: ${error.message}`);
    }
  }

  async function expectCampaignRules(
    page: Page,
    campaignId: string,
    campaignName: string,
    characterName: string,
    ownMove: string,
    otherMove: string
  ): Promise<void> {
    await page.goto(campaignUrl(campaignId));
    await expect(page.getByRole("heading", { name: campaignName })).toBeVisible();

    // The sidebar moves are the campaign ruleset's moves.
    const filter = page.getByRole("textbox", { name: "Filter Moves" });
    await filter.fill(ownMove);
    await expect(
      page.getByRole("button", { name: ownMove, exact: true })
    ).toBeVisible();
    await filter.fill(otherMove);
    await expect(
      page.getByRole("button", { name: otherMove, exact: true })
    ).toHaveCount(0);
    await filter.fill("");

    // Its character card carries that ruleset's stats.
    await page.getByRole("tab", { name: "Characters" }).click();
    const card = page.locator(
      `xpath=//h3[normalize-space()='${characterName}']/ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' MuiCard-root ')][1]`
    );
    await expect(card).toBeVisible();
    for (const stat of ["edge", "heart", "iron", "shadow", "wits"]) {
      await expect(card.getByText(stat, { exact: true })).toBeVisible();
    }
    await expect(card.getByText("Momentum", { exact: true })).toBeVisible();
  }

  test("an Ironsworn and a Starforged campaign each play by their own rules", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/campaigns");

    const starforgedId = await createCampaignViaDialog(
      page,
      starforgedName,
      true
    );
    campaignIds.push(starforgedId);
    await addCampaignCharacter(starforgedId, "E2E Nova", "starforged");
    await expectCampaignRules(
      page,
      starforgedId,
      starforgedName,
      "E2E Nova",
      "Set a Course",
      "Undertake a Journey"
    );

    await page.goto("/campaigns");
    const classicId = await createCampaignViaDialog(page, classicName, false);
    campaignIds.push(classicId);
    await addCampaignCharacter(classicId, "E2E Rowan", "classic");
    await expectCampaignRules(
      page,
      classicId,
      classicName,
      "E2E Rowan",
      "Undertake a Journey",
      "Set a Course"
    );

    // Opening the Starforged campaign again shows its rules, no reload.
    await expectCampaignRules(
      page,
      starforgedId,
      starforgedName,
      "E2E Nova",
      "Set a Course",
      "Undertake a Journey"
    );
  });
});
