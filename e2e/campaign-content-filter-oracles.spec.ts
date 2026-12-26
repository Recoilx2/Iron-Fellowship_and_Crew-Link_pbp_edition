import { test, expect } from "@playwright/test";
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
 * A campaign's content filter hides oracle tables from its oracles
 * list (ticket #392): with a rule line set through the API hiding
 * classic's Action table, the campaign's Oracles list offers its
 * sibling Theme table but no Action table. Both tables sit in the
 * "Action and Theme Oracles" collection, so searching "Action"
 * still matches the group — Theme staying visible proves the list
 * loaded and searched, while the exact-text absence proves the
 * filtered table is gone.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const ACTION_LINE = "!oracle_rollable:classic/action_and_theme/action";

test.describe("campaign content filter oracles", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  const campaignIds: string[] = [];
  const stamp = Date.now();
  const campaignName = `E2E Oracle Filter ${stamp}`;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-content-filter-oracles-gm");
  });

  test.afterAll(async () => {
    for (const campaignId of campaignIds) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("a filtered table is absent from the campaign's oracles list", async ({
    page,
  }) => {
    const campaignId = await createCampaignAs(
      gm,
      campaignName,
      "co-op",
      "classic",
    );
    campaignIds.push(campaignId);

    // The filter, set through the API: hide classic's Action table.
    const { error: filterError } = await gm.client
      .from("campaigns")
      .update({
        content_filter: { lines: [ACTION_LINE] },
      })
      .eq("id", campaignId);
    if (filterError) {
      throw new Error(
        `e2e: could not set the campaign filter: ${filterError.message}`,
      );
    }
    const { data: campaigns, error: readError } = await gm.client
      .from("campaigns")
      .select("content_filter")
      .eq("id", campaignId);
    if (readError) {
      throw new Error(
        `e2e: could not read back the filter: ${readError.message}`,
      );
    }
    expect(campaigns).toHaveLength(1);
    expect(campaigns?.[0].content_filter).toMatchObject({
      lines: [ACTION_LINE],
    });

    await signInAs(page, config, gm, campaignUrl(campaignId));
    await expect(
      page.getByRole("heading", { name: campaignName }),
    ).toBeVisible();

    // The campaign's oracles list: searching "Action" offers no
    // Action table, while the unfiltered sibling Theme stays.
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();
    await page.getByRole("button", { name: "Oracles", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByPlaceholder("Search oracles").fill("Action");
    await expect(dialog.getByText("Theme", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Action", { exact: true })).toHaveCount(0);
  });
});
