import type { Page } from "@playwright/test";
import { expect } from "./test";

/**
 * Creating a campaign through the New campaign steps (#731): from
 * the Campaigns page's New campaign link, through name, rules and
 * adventure to step 4's Create campaign, the join link and Copy,
 * and Open the campaign onto the new campaign's page. Specs that
 * used to drive the create-campaign dialog from the Campaigns page
 * drive these steps instead. The page must already be on
 * /campaigns.
 */
export interface CreateCampaignThroughStepsOptions {
  name: string;
  /** The how-you'll-play choice's button text; step 1 starts on With a GM. */
  type?: "With a GM" | "Co-op" | "Solo";
  /** The ruleset radio's name; step 2 starts on Ironsworn. */
  ruleset?: string;
  /** The adventure radio's name; step 3 starts on no adventure. */
  adventureName?: string;
}

export async function createCampaignThroughSteps(
  page: Page,
  options: CreateCampaignThroughStepsOptions
): Promise<string> {
  const { name, type, ruleset, adventureName } = options;

  await page.getByRole("link", { name: "New campaign" }).first().click();
  await expect(
    page.getByRole("heading", { name: "Name your campaign" })
  ).toBeVisible();
  await page.getByLabel("Campaign name").fill(name);
  if (type && type !== "With a GM") {
    await page.locator("button", { hasText: type }).first().click();
  }
  await page.getByRole("button", { name: "Next: Rules" }).click();

  await expect(page.getByText("Step 2 of 4")).toBeVisible();
  if (ruleset) {
    await page
      .getByRole("radio", { name: new RegExp(`^${ruleset} `) })
      .check();
  }
  await page.getByRole("button", { name: "Next: Adventure" }).click();

  await expect(page.getByText("Step 3 of 4")).toBeVisible();
  if (adventureName) {
    await page
      .getByRole("radio", { name: new RegExp(adventureName) })
      .check();
  }
  await page.getByRole("button", { name: "Next: Invite" }).click();

  await expect(page.getByText("Step 4 of 4")).toBeVisible();
  await page.getByRole("button", { name: "Create campaign" }).click();

  // Solo campaigns show no join link; every other kind shows it
  // with Copy once the campaign exists.
  if (type !== "Solo") {
    await expect(page.getByLabel("Join link")).toHaveValue(
      /\/campaigns\/[^/]+\/join$/
    );
    await expect(page.getByRole("button", { name: "Copy" })).toBeVisible();
  }

  await page.getByRole("button", { name: "Open the campaign" }).click();
  await expect(page).toHaveURL(/\/campaigns\/[^/]+$/);
  await expect(page.getByRole("heading", { name })).toBeVisible();
  // The campaign page adds ?tab=chat to the URL; the id is its last
  // path segment.
  return new URL(page.url()).pathname.split("/").pop() ?? "";
}
