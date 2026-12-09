import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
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
 * A setting truth's sub-option (ticket #254): with the mounted Frontier
 * ruleset served through a route intercept, a GM selecting a truth option
 * sees its sub-table rows as choices, picks one, and the choice survives a
 * reload. Completing every truth then switches the World tab from the
 * chooser to the read-only truths view, where the chosen sub-option shows
 * as plain text on its card (#266). The shipped Ironsworn copy carries no
 * truth sub-tables, so the test mounts the fixture the replacement spec
 * already uses, extended with two truths -- one with a table, one without,
 * so the chooser stays open after the first choice.
 *
 * Nothing here may skip: setup throws without a running stack.
 */
const fixture = (name: string) =>
  readFileSync(new URL(`../supabase/site/config-replacement/${name}`, import.meta.url));

const TRUTH_SUMMARY = "The first light on the ridge marks the way.";
const SUB_OPTION = "A smouldering signal fire";
const SECOND_TRUTH_DESCRIPTION = "A second wind carries the weary home.";

test.describe("world truth sub-options", () => {
  let config: StackConfig;
  let campaignId: string;
  const campaignName = `E2E Truths ${Date.now()}`;
  let gm: E2EPerson;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-truths-gm");
    // Co-op makes the founder a GM, whose World tab shows the truth chooser.
    campaignId = await createCampaignAs(gm, campaignName, "co-op");

    // The world starts with no truths chosen, so the chooser is shown.
    const worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: "E2E Truth World",
      owner_ids: [gm.userId],
    });
    if (worldError) {
      throw new Error(`e2e: could not create world: ${worldError.message}`);
    }
    const { error: linkError } = await gm.client
      .from("campaigns")
      .update({ world_id: worldId })
      .eq("id", campaignId);
    if (linkError) {
      throw new Error(`e2e: could not link world: ${linkError.message}`);
    }
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("a GM picks a truth sub-option and sees it on the read-only truths view after a reload", async ({
    page,
  }) => {
    await page.route("**/config/rulesets/manifest.json", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: fixture("manifest.json").toString("utf8"),
      }),
    );
    await page.route("**/config/rulesets/frontier.json", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: fixture("frontier.json").toString("utf8"),
      }),
    );

    await signInAs(page, config, gm, campaignUrl(campaignId));

    const sections = page.getByRole("tablist", { name: "Campaign sections" });
    await sections.getByRole("tab", { name: "World", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "1. First Light" })
    ).toBeVisible();

    const card = page
      .locator(".MuiCard-root", { hasText: TRUTH_SUMMARY })
      .first();
    const subOption = card.getByRole("radio", { name: SUB_OPTION });

    // The option carries its table, but nothing is chosen yet.
    await expect(subOption).toBeVisible();
    await expect(subOption).toBeDisabled();

    // Choosing the option enables its rows; choosing a row stores its index.
    await card.getByText(TRUTH_SUMMARY).click();
    await expect(subOption).toBeEnabled();
    await subOption.check();
    await expect(subOption).toBeChecked();

    await page.reload();
    await sections.getByRole("tab", { name: "World", exact: true }).click();

    await expect(page.getByText(TRUTH_SUMMARY)).toBeVisible();
    const reloadedCard = page
      .locator(".MuiCard-root", { hasText: TRUTH_SUMMARY })
      .first();
    await expect(
      reloadedCard.getByRole("radio", { name: SUB_OPTION })
    ).toBeChecked();

    // Completing the remaining truth switches the World tab from the
    // chooser to the read-only truths view: truth cards with the chosen
    // sub-option as plain text, no radio choices. Waiting for the radio
    // to go also waits for the pick to reach the store.
    const secondCard = page
      .locator(".MuiCard-root", { hasText: SECOND_TRUTH_DESCRIPTION })
      .first();
    await secondCard.getByText(SECOND_TRUTH_DESCRIPTION).click();

    const readOnlyCard = page
      .locator(".MuiCard-root", { hasText: TRUTH_SUMMARY })
      .first();
    await expect(readOnlyCard.getByText(SUB_OPTION)).toBeVisible();
    await expect(
      readOnlyCard.getByRole("radio", { name: SUB_OPTION })
    ).toHaveCount(0);

    await page.reload();
    await sections.getByRole("tab", { name: "World", exact: true }).click();

    const reloadedReadOnlyCard = page
      .locator(".MuiCard-root", { hasText: TRUTH_SUMMARY })
      .first();
    await expect(reloadedReadOnlyCard.getByText(SUB_OPTION)).toBeVisible();
    await expect(
      reloadedReadOnlyCard.getByRole("radio", { name: SUB_OPTION })
    ).toHaveCount(0);
    await expect(page.getByText(SECOND_TRUTH_DESCRIPTION)).toBeVisible();
  });
});
