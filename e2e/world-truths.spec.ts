import { test, expect } from "@playwright/test";
import { createClient } from "@supabase/supabase-js";
import { readFileSync } from "node:fs";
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
 * A setting truth's sub-option (ticket #254): with the mounted Frontier
 * ruleset served through a route intercept, a GM selecting a truth option
 * sees its sub-table rows as choices, picks one, and the choice survives a
 * reload. The shipped Ironsworn copy carries no truth sub-tables, so the
 * test mounts the fixture the replacement spec already uses, extended with
 * two truths -- one with a table, one without, so the chooser stays open
 * after the first choice. The campaign is created with Frontier as its
 * ruleset (#284): a campaign plays by its own ruleset, so the mounted
 * replacement the bootstrap loads is no longer what its pages show.
 *
 * Nothing here may skip: setup throws without a running stack.
 */
const fixture = (name: string) =>
  readFileSync(new URL(`../supabase/site/config-replacement/${name}`, import.meta.url));

const TRUTH_SUMMARY = "The first light on the ridge marks the way.";
const SUB_OPTION = "A smouldering signal fire";

test.describe("world truth sub-options", () => {
  let config: StackConfig;
  let campaignId: string;
  const campaignName = `E2E Truths ${Date.now()}`;
  let gm: E2EPerson;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-truths-gm");
    // The campaign's ruleset must have a catalogue row for the foreign key
    // (#284); the stack-start sync writes mounted rows once #291 lands, so
    // until then the test writes Frontier's row with the service key.
    const admin = createClient(config.url, config.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { error: rowError } = await admin.from("rulesets").upsert(
      { id: "frontier", name: "Frontier Ruleset", creator: null, source: "mounted" },
      { onConflict: "id", ignoreDuplicates: true },
    );
    if (rowError) {
      throw new Error(`e2e: could not create frontier ruleset row: ${rowError.message}`);
    }
    // Co-op makes the founder a GM, whose World tab shows the truth chooser.
    const { data, error: campaignError } = await gm.client.rpc(
      "create_campaign",
      { cname: campaignName, ctype: "co-op", cruleset: "frontier" },
    );
    if (campaignError || !data) {
      throw new Error(`e2e: could not create campaign: ${campaignError?.message}`);
    }
    campaignId = Array.isArray(data) ? data[0] : data;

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

  test("a GM picks a truth sub-option and it survives a reload", async ({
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
  });
});
