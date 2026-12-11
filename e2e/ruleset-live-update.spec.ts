import { test, expect } from "@playwright/test";
import {
  adminClient,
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
 * Importing over a ruleset updates open campaigns without a reload
 * (spec #247, ticket #290): a second browser with a campaign on the
 * ruleset open sees the imported-over move live. The ruleset row update
 * fires the broadcast trigger (decision #276), the open page's listener
 * reloads the ruleset through the catalogue, and the moves sidebar
 * rebuilds — proven by a window marker that a reload would erase.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const rulesetName = `E2E Live Ruleset ${stamp}`;
const campaignName = `E2E Live Campaign ${stamp}`;
const originalMoveName = `Original Live Move ${stamp}`;
const importedMoveName = `Imported Over Live Move ${stamp}`;

function moveSource() {
  return {
    title: rulesetName,
    url: "https://example.com/e2e-live-update",
    license: "https://creativecommons.org/licenses/by/4.0",
    date: "2026-11-27",
    authors: [{ name: "E2E" }],
  };
}

function packageWithMove(moveKey: string, moveName: string) {
  return {
    _id: "e2e_live_update",
    type: "ruleset",
    datasworn_version: "0.3.0",
    title: rulesetName,
    url: "https://example.com/e2e-live-update",
    license: "https://creativecommons.org/licenses/by/4.0",
    date: "2026-11-27",
    authors: [{ name: "E2E" }],
    rules: {
      stats: {},
      condition_meters: {},
      special_tracks: {},
      impacts: {},
      tags: {},
    },
    oracles: {},
    moves: {
      live_moves: {
        _id: "move_category:e2e_live_update/live_moves",
        type: "move_category",
        name: "Live Moves",
        _source: moveSource(),
        contents: {
          [moveKey]: {
            _id: `move:e2e_live_update/live_moves/${moveKey}`,
            type: "move",
            roll_type: "no_roll",
            name: moveName,
            _source: moveSource(),
            text: `When you check the live update, confirm ${moveName} appears.`,
            trigger: {
              text: "When you check the live update",
              conditions: [],
            },
            allow_momentum_burn: false,
            outcomes: null,
          },
        },
        collections: {},
      },
    },
    assets: {},
  };
}

test.describe("importing over a ruleset updates an open campaign live", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let rulesetId = "";
  let campaignId = "";

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-ruleset-live-update");

    const { data, error } = await gm.client
      .from("rulesets")
      .insert({
        name: rulesetName,
        creator: gm.userId,
        source: "user",
        content: packageWithMove("original_move", originalMoveName),
        settings: {},
      })
      .select()
      .single();
    if (error || !data) {
      throw new Error(`e2e: could not create ruleset: ${error?.message}`);
    }
    rulesetId = String((data as { id: string }).id);

    // Co-op makes the founder a GM, so the campaign page shows the moves
    // sidebar the assertions read.
    const created = await gm.client.rpc("create_campaign", {
      cname: campaignName,
      ctype: "co-op",
      cruleset: rulesetId,
    });
    if (created.error) {
      throw new Error(
        `e2e: could not create campaign: ${created.error.message}`
      );
    }
    campaignId = Array.isArray(created.data)
      ? String(created.data[0])
      : String(created.data);
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (rulesetId) {
      // Best-effort cleanup: the delete resolves with an error instead of
      // throwing, so a failed cleanup must not mask a test result.
      await adminClient(config).from("rulesets").delete().eq("id", rulesetId);
    }
    if (gm) {
      await deletePerson(config, gm.userId).catch(() => {});
    }
  });

  test("the imported-over move appears in a second browser's open campaign, with no reload", async ({
    browser,
  }) => {
    const viewerContext = await browser.newContext();
    const importerContext = await browser.newContext();
    const viewerPage = await viewerContext.newPage();
    const importerPage = await importerContext.newPage();
    try {
      await signInAs(viewerPage, config, gm, campaignUrl(campaignId));
      await expect(
        viewerPage.getByRole("heading", { name: campaignName })
      ).toBeVisible();

      // The open campaign plays by the seeded ruleset: its original move
      // is in the sidebar, the imported-over one is not there yet.
      const filter = viewerPage.getByRole("textbox", { name: "Filter Moves" });
      await filter.fill(originalMoveName);
      await expect(
        viewerPage.getByRole("button", { name: originalMoveName, exact: true })
      ).toBeVisible();
      await filter.fill(importedMoveName);
      await expect(
        viewerPage.getByRole("button", { name: importedMoveName, exact: true })
      ).toHaveCount(0);
      await filter.fill("");

      // A reload would erase this marker; the update must arrive live.
      await viewerPage.evaluate(() => {
        (window as unknown as { e2eLiveUpdateMarker?: string }).e2eLiveUpdateMarker =
          "still-here";
      });

      // In the other browser, import the replacement file over the
      // ruleset (same Datasworn id, the new move in place of the old).
      await signInAs(importerPage, config, gm, "/rulesets");
      await expect(
        importerPage.getByRole("heading", { name: rulesetName, exact: true })
      ).toBeVisible();
      await importerPage
        .getByRole("button", { name: `Import over ${rulesetName}` })
        .click();
      await importerPage
        .locator('input[aria-label="Import ruleset file"]')
        .setInputFiles({
          name: "ruleset-over.ruleset.json",
          mimeType: "application/json",
          buffer: Buffer.from(
            JSON.stringify({
              format: "iron-fellowship-ruleset",
              version: 1,
              name: rulesetName,
              settings: {},
              datasworn: packageWithMove("imported_move", importedMoveName),
            })
          ),
        });

      // Without any reload, the viewer's campaign rebuilds its rules:
      // the new move shows up and the replaced one is gone.
      await filter.fill(importedMoveName);
      await expect(
        viewerPage.getByRole("button", { name: importedMoveName, exact: true })
      ).toBeVisible();
      await filter.fill(originalMoveName);
      await expect(
        viewerPage.getByRole("button", { name: originalMoveName, exact: true })
      ).toHaveCount(0);

      const marker = await viewerPage.evaluate(() => {
        return (window as unknown as { e2eLiveUpdateMarker?: string })
          .e2eLiveUpdateMarker;
      });
      expect(marker).toBe("still-here");
    } finally {
      await viewerContext.close().catch(() => {});
      await importerContext.close().catch(() => {});
    }
  });
});
