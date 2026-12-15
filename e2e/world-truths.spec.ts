import { test, expect } from "@playwright/test";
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
 * reload. Completing every truth then switches the World tab from the
 * chooser to the read-only truths view, where the chosen sub-option shows
 * as plain text on its card (#266). The shipped Ironsworn copy carries no
 * truth sub-tables, so the test mounts the example config-file ruleset
 * fixture, extended with two truths -- one with a table, one without, so
 * the chooser stays open after the first choice. The campaign is created
 * with Frontier as its ruleset (#284, #291): a campaign plays by its own
 * ruleset, and Frontier's catalogue row is written at stack start by the
 * migrate service.
 *
 * Nothing here may skip: setup throws without a running stack.
 */
const fixture = (name: string) =>
  readFileSync(new URL(`../supabase/site/config/rulesets/${name}`, import.meta.url));

const TRUTH_SUMMARY = "The first light on the ridge marks the way.";
const SUB_OPTION = "A smouldering signal fire";
const SECOND_TRUTH_DESCRIPTION = "A second wind carries the weary home.";

test.describe("world truth sub-options", () => {
  let config: StackConfig;
  let campaignId: string;
  let worldId: string;
  const campaignName = `E2E Truths ${Date.now()}`;
  let gm: E2EPerson;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-truths-gm");
    // The campaign's ruleset must have a catalogue row for the foreign key
    // (#284); the stack-start sync writes Frontier's mounted row from the
    // default config manifest (#291), so no row is written here.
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
    worldId = crypto.randomUUID();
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

  // Choosing a sub-option saves asynchronously (the chooser settles its
  // checked state at once), so a reload right after checking can outrun
  // the write and re-seed the unchosen row. Poll the saved world row
  // first, as the world-description spec does, so the reload below is
  // deterministic.
  async function savedSubOptionIndex(): Promise<unknown> {
    const { data, error } = await gm.client
      .from("worlds")
      .select("new_truths")
      .eq("id", worldId);
    expect(error).toBeNull();
    const row = data?.[0] as
      | {
          new_truths?: {
            first_light?: { selectedSubItemIndex?: unknown };
          };
        }
      | undefined;
    return row?.new_truths?.first_light?.selectedSubItemIndex;
  }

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
    // The saved sub-option is the rows' second entry ("A smouldering
    // signal fire"); wait for that write before reloading onto it.
    await expect
      .poll(() => savedSubOptionIndex(), { timeout: 30000 })
      .toBe(1);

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
