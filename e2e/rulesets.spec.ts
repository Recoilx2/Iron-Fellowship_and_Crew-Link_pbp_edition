import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";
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
 * The rulesets page (spec #247, ticket #288): every signed-in user sees the
 * catalogue, a ruleset's creator sees its delete action and nobody else
 * does, deleting an unused own ruleset removes it, and deleting one a
 * campaign uses shows the in-use message and keeps it. The page is linked
 * from the main settings menu (decision #299).
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

test.describe("rulesets page", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let ownRulesetId = "";
  let inUseRulesetId = "";
  let campaignId = "";
  const stamp = Date.now();
  const ownName = `E2E Own Ruleset ${stamp}`;
  const inUseName = `E2E In-use Ruleset ${stamp}`;
  const campaignName = `E2E Rulesets Campaign ${stamp}`;

  async function createUserRuleset(name: string): Promise<string> {
    const { data, error } = await gm.client
      .from("rulesets")
      .insert({
        name,
        creator: gm.userId,
        source: "user",
        content: { _id: "e2e-rulesets-page", type: "ruleset" },
        settings: {},
      })
      .select()
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not create ruleset: ${error?.message}`);
    }
    return data.id;
  }

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-rulesets-page");
    ownRulesetId = await createUserRuleset(ownName);
    inUseRulesetId = await createUserRuleset(inUseName);
    const { data, error } = await gm.client.rpc("create_campaign", {
      cname: campaignName,
      ctype: "co-op",
      cruleset: inUseRulesetId,
    });
    if (error || !data) {
      throw new Error(`e2e: could not create campaign: ${error?.message}`);
    }
    campaignId = Array.isArray(data) ? data[0] : data;
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    for (const rulesetId of [ownRulesetId, inUseRulesetId]) {
      if (rulesetId) {
        await gm.client.from("rulesets").delete().eq("id", rulesetId);
      }
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  async function openSettingsMenu(page: Page): Promise<void> {
    await page.getByRole("button", { name: "User Settings" }).first().click();
    await expect(
      page.getByRole("menuitem", { name: "Rulesets" })
    ).toBeVisible();
  }

  test("lists the catalogue, offers delete only to the creator, and refuses an in-use ruleset", async ({
    page,
  }) => {
    await signInAs(page, config, gm, "/rulesets");

    await expect(
      page.getByRole("heading", { name: "Rulesets", exact: true })
    ).toBeVisible();
    // The built-ins are listed for every signed-in user.
    await expect(
      page.getByRole("heading", { name: "Ironsworn", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Starforged", exact: true })
    ).toBeVisible();
    await expect(page.getByText("Built-in", { exact: true }).first()).toBeVisible();

    // Delete appears only on the signed-in creator's own rulesets.
    await expect(
      page.getByRole("button", { name: `Delete ${ownName}` })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Delete Ironsworn" })
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Delete Starforged" })
    ).toHaveCount(0);

    // Deleting the ruleset the campaign uses is refused, plainly, and the
    // row stays.
    await page.getByRole("button", { name: `Delete ${inUseName}` }).click();
    await expect(
      page.getByText("This ruleset is in use by a campaign or character")
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { name: inUseName, exact: true })
    ).toBeVisible();

    // Deleting the unused own ruleset removes it.
    await page.getByRole("button", { name: `Delete ${ownName}` }).click();
    await expect(
      page.getByRole("heading", { name: ownName, exact: true })
    ).toHaveCount(0);
  });

  test("the settings menu links to the rulesets page", async ({ page }) => {
    await signInAs(page, config, gm, "/campaigns");
    await openSettingsMenu(page);
    await page.getByRole("menuitem", { name: "Rulesets" }).click();
    await expect(page).toHaveURL(/\/rulesets$/);
    await expect(
      page.getByRole("heading", { name: "Rulesets", exact: true })
    ).toBeVisible();
  });
});
