import type { Page } from "@playwright/test";
import { expect } from "./test";

/**
 * Starting a campaign from an adventure's page through the New
 * campaign steps (#746): Start campaign in the header opens the
 * steps with the adventure in the address, and the four steps run
 * to step 4's Create campaign. The page must already be on the
 * adventure's page. Creating stops at Create campaign pressed:
 * a spec whose picture copy fails drives the step-4 Retry itself,
 * and every other spec opens the created campaign with
 * openCreatedCampaign below.
 */
export interface StartCampaignThroughStepsOptions {
  campaignName: string;
  /** The adventure's name, as the steps' title names it. */
  playsetName: string;
  /** The ruleset radio to pick on step 2, when the steps do not
   *  already start on the wanted rules. */
  ruleset?: string;
  /** The ruleset expected already chosen on step 2 (the adventure's
   *  suggestion), asserted checked without picking it. */
  rulesetChecked?: string;
}

export async function fillStepsAndCreateCampaign(
  page: Page,
  options: StartCampaignThroughStepsOptions
): Promise<void> {
  const { campaignName, playsetName, ruleset, rulesetChecked } = options;

  await page.getByRole("link", { name: "Start campaign" }).click();
  await expect(
    page.getByRole("heading", {
      name: `New campaign from ${playsetName}`,
      level: 1,
    })
  ).toBeVisible();
  await expect(page).toHaveURL(/\/campaigns\/new\?adventure=[^&]+/);

  await page.getByLabel("Campaign name").fill(campaignName);
  await page.getByRole("button", { name: "Next: Rules" }).click();

  await expect(page.getByText("Step 2 of 4")).toBeVisible();
  if (rulesetChecked) {
    await expect(
      page.getByRole("radio", { name: new RegExp(`^${rulesetChecked} `) })
    ).toBeChecked();
  }
  if (ruleset) {
    await page
      .getByRole("radio", { name: new RegExp(`^${ruleset} `) })
      .check();
  }
  await page.getByRole("button", { name: "Next: Adventure" }).click();

  await expect(page.getByText("Step 3 of 4")).toBeVisible();
  await expect(
    page.getByRole("radio", { name: new RegExp(playsetName) })
  ).toBeChecked();
  await page.getByRole("button", { name: "Next: Invite" }).click();

  await expect(page.getByText("Step 4 of 4")).toBeVisible();
  await page.getByRole("button", { name: "Create campaign" }).click();
}

/**
 * Opens the campaign step 4 created, once its join link shows,
 * and returns its id from the campaign page's address.
 */
export async function openCreatedCampaign(page: Page): Promise<string> {
  const joinField = page.getByLabel("Join link");
  await expect(joinField).toHaveValue(/\/campaigns\/[^/]+\/join$/, {
    timeout: 30000,
  });
  // The id rides in the join link: reading the address after the
  // click could still catch the steps' own /campaigns/new address.
  const joinValue = await joinField.inputValue();
  const campaignId = new URL(joinValue).pathname.split("/")[2] ?? "";
  expect(campaignId).not.toBe("");
  await page.getByRole("button", { name: "Open the campaign" }).click();
  await expect(page).toHaveURL(new RegExp(`/campaigns/${campaignId}`), {
    timeout: 30000,
  });
  return campaignId;
}

/**
 * Starts a campaign from the adventure's page through the steps
 * and opens it, returning the new campaign's id. The page must
 * already be on the adventure's page.
 */
export async function startCampaignFromPlaysetThroughSteps(
  page: Page,
  options: StartCampaignThroughStepsOptions
): Promise<string> {
  await fillStepsAndCreateCampaign(page, options);
  const campaignId = await openCreatedCampaign(page);
  await expect(
    page.getByRole("heading", { name: options.campaignName, exact: true })
  ).toBeVisible();
  return campaignId;
}
