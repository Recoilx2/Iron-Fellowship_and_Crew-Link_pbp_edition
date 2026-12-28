import { type Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  campaignUrl,
  createCampaignAs,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  joinCampaignAs,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";

/**
 * The party panel next to an open location map (ticket #340): opening
 * a location's map on the campaign page shows the panel beside the
 * map, with the same characters and highlights as the sidebar panel;
 * the same map on a world's own page, or on the world tab of a
 * character sheet in the campaign, shows no panel at all. Below md
 * the beside-map panel is hidden with the sidebar (#356), so a
 * phone's map keeps its full width.
 *
 * Nothing here may skip: setup throws without a running stack copy, so
 * a misconfigured run fails instead of passing silently.
 */

const LOCATION_NAME = "E2E Party Map Location";
const ALDA = "E2E Alda Maphero";
const BORIN = "E2E Borin Maphero";

test.describe("party panel next to an open location map", () => {
  // A player's side of these campaign screens reads an NPC's notes with
  // the GM-held part refused 403 while the map and panel under test
  // read fine; the browser logs the refused request. Declared here, for
  // this spec only (#986).
  test.use({
    allowedConsoleStatuses: {
      statuses: [
        {
          status: 403,
          reason:
            "a player's side of these campaign screens reads an NPC's notes with the GM-held part refused 403 while the map and panel under test read fine; the browser logs the refused request",
        },
      ],
    },
  });
  let config: StackConfig;
  let gm: E2EPerson;
  let player: E2EPerson;
  let people: E2EPerson[] = [];
  let campaignId: string;
  let worldId: string;
  let aldaId: string;
  const campaignName = `E2E Party Panel Map ${Date.now()}`;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-party-map-gm");
    player = await createPerson(config, "e2e-party-map-player");
    people = [gm, player];
    // Co-op makes the founder a GM of the campaign.
    campaignId = await createCampaignAs(gm, campaignName, "co-op");
    await joinCampaignAs(player, campaignId);

    worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: "E2E Party Map world",
      setting_key: "ironlands",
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
    const { error: locationError } = await gm.client
      .from("world_locations")
      .insert({
        id: crypto.randomUUID(),
        world_id: worldId,
        name: LOCATION_NAME,
        shared_with_players: true,
        show_map: true,
      });
    if (locationError) {
      throw new Error(
        `e2e: could not create location: ${locationError.message}`
      );
    }
    // Two active campaign characters, one per owner, with stats: the
    // panel beside the map must list both and highlight Alda's edge.
    // Ids are generated here so the inserts need no RETURNING clause
    // (the #69 pattern).
    aldaId = crypto.randomUUID();
    const borinId = crypto.randomUUID();
    const { error: aldaError } = await player.client.from("characters").insert({
      id: aldaId,
      owner_id: player.userId,
      campaign_id: campaignId,
      world_id: worldId,
      ruleset_id: "classic",
      name: ALDA,
      stats: { edge: 3, heart: 2, iron: 1, shadow: 2, wits: 2 },
    });
    if (aldaError) {
      throw new Error(
        `e2e: could not create player character: ${aldaError.message}`
      );
    }
    const { error: borinError } = await gm.client.from("characters").insert({
      id: borinId,
      owner_id: gm.userId,
      campaign_id: campaignId,
      world_id: worldId,
      ruleset_id: "classic",
      name: BORIN,
      stats: { edge: 2, heart: 2, iron: 2, shadow: 1, wits: 2 },
    });
    if (borinError) {
      throw new Error(
        `e2e: could not create GM character: ${borinError.message}`
      );
    }
  });

  test.afterAll(async () => {
    if (campaignId) {
      await deleteCampaignAsAdmin(config, campaignId).catch(() => undefined);
    }
    if (worldId) {
      try {
        await gm.client.from("worlds").delete().eq("id", worldId);
      } catch {
        // Cleanup only.
      }
    }
    await Promise.all(
      people.map((person) =>
        deletePerson(config, person.userId).catch(() => undefined)
      )
    );
    people = [];
  });

  function panels(page: Page) {
    return page.getByTestId("party-panel");
  }

  // The beside-the-map panel is the one standing to the right of the
  // map's first hexagon and overlapping it vertically; the sidebar
  // panel stands at the page's left edge instead.
  async function panelBesideMap(page: Page) {
    const all = panels(page);
    await expect(all).toHaveCount(2);
    const hexBox = await page.locator("polygon.hexagon").first().boundingBox(); // eslint-disable-line no-restricted-syntax -- static map geometry once the hexagon is visible and both panels exist
    expect(hexBox).not.toBeNull();
    for (let i = 0; i < (await all.count()); i++) {
      const box = await all.nth(i).boundingBox(); // eslint-disable-line no-restricted-syntax -- static panel geometry once the map and both panels are settled
      if (
        box &&
        hexBox &&
        box.x >= hexBox.x &&
        box.y < hexBox.y + hexBox.height &&
        box.y + box.height > hexBox.y
      ) {
        return all.nth(i);
      }
    }
    throw new Error("e2e: no party panel beside the map");
  }

  test("shows beside the map in a campaign with the sidebar's characters; shows none on the world's own page or a character sheet's world tab", async ({
    page,
  }) => {
    // Wide enough for the map and the panel to sit side by side.
    await page.setViewportSize({ width: 1600, height: 1000 });
    await signInAs(page, config, gm, campaignUrl(campaignId));

    // Only the sidebar panel until a map opens.
    await expect(panels(page)).toHaveCount(1);
    await expect(panels(page).getByText(ALDA)).toBeVisible();

    const sections = page.getByRole("tablist", {
      name: "Campaign sections",
    });
    await sections.getByRole("tab", { name: "Locations" }).click();
    await expect(page.getByText(LOCATION_NAME).first()).toBeVisible();
    await page.getByText(LOCATION_NAME).first().click();
    await expect(page.locator("polygon.hexagon").first()).toBeVisible();

    // Beside the map now stands a second panel with the campaign's
    // characters, Alda's highest edge highlighted -- the same content
    // as the sidebar panel's.
    const beside = await panelBesideMap(page);
    await expect(beside.getByText(ALDA)).toBeVisible();
    await expect(beside.getByText(BORIN)).toBeVisible();
    const besideEdge = beside.getByTestId(`party-cell-${aldaId}-edge`);
    await expect(besideEdge).toHaveText("3");
    await expect(besideEdge).toHaveAttribute("data-highest", "true");
    const both = panels(page);
    for (let i = 0; i < (await both.count()); i++) {
      await expect(both.nth(i).getByText(ALDA)).toBeVisible();
      await expect(
        both.nth(i).getByTestId(`party-cell-${aldaId}-edge`)
      ).toHaveAttribute("data-highest", "true");
    }

    // The same map from the world's own page shows no panel.
    await signInAs(page, config, gm, `/worlds/${worldId}`);
    await page.getByRole("tab", { name: "Locations" }).click();
    await expect(page.getByText(LOCATION_NAME).first()).toBeVisible();
    await page.getByText(LOCATION_NAME).first().click();
    await expect(page.locator("polygon.hexagon").first()).toBeVisible();
    await expect(panels(page)).toHaveCount(0);

    // The same map from Alda's character sheet world tab (which sets
    // the same current campaign) shows no panel either.
    await signInAs(page, config, player, `/characters/${aldaId}?tab=location`);
    await expect(page.getByText(LOCATION_NAME).first()).toBeVisible();
    await page.getByText(LOCATION_NAME).first().click();
    await expect(page.locator("polygon.hexagon").first()).toBeVisible();
    await expect(panels(page)).toHaveCount(0);
  });

  test("hides beside the map on a phone, with the sidebar (#356)", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signInAs(page, config, gm, campaignUrl(campaignId));

    // Phones reach Locations from the bottom bar's World screen
    // (the my-notes.spec.ts pattern): the campaign tabs are hidden.
    const worldAction = page.getByRole("button", {
      name: "World",
      exact: true,
    });
    await expect(worldAction).toBeVisible();
    await worldAction.click();
    const sections = page.getByRole("tablist", {
      name: "World sections",
    });
    await sections.getByRole("tab", { name: "Locations" }).click();
    await expect(page.getByText(LOCATION_NAME).first()).toBeVisible();
    await page.getByText(LOCATION_NAME).first().click();
    await expect(page.locator("polygon.hexagon").first()).toBeVisible();

    // Below md no party panel shows beside the (full-width) map --
    // hidden with the sidebar, per #356. The sidebar panel's DOM
    // node is still there, hidden by SectionWithSidebar; the
    // beside-map one is not mounted at all.
    const all = panels(page);
    await expect(all).toHaveCount(1);
    for (let i = 0; i < (await all.count()); i++) {
      await expect(all.nth(i)).toBeHidden();
    }
  });
});
