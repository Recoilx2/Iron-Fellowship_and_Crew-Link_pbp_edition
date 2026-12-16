import { test, expect, type Page } from "@playwright/test";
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
 * Tokens on a location's hex map (tickets #335, #343, #353): a
 * campaign GM places two character tokens from the campaign page's
 * Locations tab, moves one to another cell with the same tool and
 * reloads to see it there, removes it, and reloads to still see the
 * other; the same map on a character sheet's world side shows no
 * tokens, because tokens belong to the campaign page alone. An NPC
 * token is placed the same way from the NPC picker, moved to another
 * cell, and still seen there after a reload.
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

const LOCATION_NAME = "E2E Token Location";
const ALDA = "E2E Alda Tokenhero";
const BORIN = "E2E Borin Tokenhero";
const NPC_NAME = "E2E Mira Tokenkeeper";

test.describe("tokens on a location map", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let player: E2EPerson;
  let people: E2EPerson[] = [];
  let campaignId: string;
  let worldId: string;
  let aldaId: string;
  const campaignName = `E2E Tokens ${Date.now()}`;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-tokens-gm");
    player = await createPerson(config, "e2e-tokens-player");
    people = [gm, player];
    // Co-op makes the founder a GM of the campaign.
    campaignId = await createCampaignAs(gm, campaignName, "co-op");
    await joinCampaignAs(player, campaignId);

    worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: "E2E Token world",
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
    // Two campaign characters, one per owner: a player holds at most one
    // active character per campaign, and character inserts are
    // owner-only, so each row goes through its owner's client. Ids are
    // generated here so the inserts need no RETURNING clause (the #69
    // pattern).
    aldaId = crypto.randomUUID();
    const borinId = crypto.randomUUID();
    const { error: aldaError } = await player.client.from("characters").insert({
      id: aldaId,
      owner_id: player.userId,
      campaign_id: campaignId,
      world_id: worldId,
      name: ALDA,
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
      name: BORIN,
    });
    if (borinError) {
      throw new Error(
        `e2e: could not create GM character: ${borinError.message}`
      );
    }
    const { error: npcError } = await gm.client.from("world_npcs").insert({
      id: crypto.randomUUID(),
      world_id: worldId,
      name: NPC_NAME,
      shared_with_players: true,
    });
    if (npcError) {
      throw new Error(`e2e: could not create NPC: ${npcError.message}`);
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

  function tokenOnMap(page: Page, tokenName: string) {
    return page.locator("g.token").filter({ hasText: tokenName });
  }

  // The token stands on the hex it was placed on: its box sits inside
  // that hexagon's box.
  async function expectTokenInHex(
    page: Page,
    tokenName: string,
    hexIndex: number
  ) {
    const token = tokenOnMap(page, tokenName);
    await expect(token).toBeVisible();
    const hexBox = await page
      .locator("polygon.hexagon")
      .nth(hexIndex)
      .boundingBox();
    const tokenBox = await token.boundingBox();
    expect(hexBox).not.toBeNull();
    expect(tokenBox).not.toBeNull();
    if (!hexBox || !tokenBox) return;
    const tokenCenterX = tokenBox.x + tokenBox.width / 2;
    const tokenCenterY = tokenBox.y + tokenBox.height / 2;
    expect(tokenCenterX).toBeGreaterThanOrEqual(hexBox.x);
    expect(tokenCenterX).toBeLessThanOrEqual(hexBox.x + hexBox.width);
    expect(tokenCenterY).toBeGreaterThanOrEqual(hexBox.y);
    expect(tokenCenterY).toBeLessThanOrEqual(hexBox.y + hexBox.height);
  }

  async function openLocationMap(page: Page) {
    const sections = page.getByRole("tablist", {
      name: "Campaign sections",
    });
    await sections.getByRole("tab", { name: "Locations" }).click();
    await expect(page.getByText(LOCATION_NAME).first()).toBeVisible();
    await page.getByText(LOCATION_NAME).first().click();
    await expect(page.locator("polygon.hexagon").first()).toBeVisible();
  }

  async function clickHexWithTokenTool(
    page: Page,
    tokenName: string,
    hexIndex: number
  ) {
    await page.getByRole("button", { name: "Place Token" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: tokenName }).click();
    await page.locator("polygon.hexagon").nth(hexIndex).click();
  }

  test("a GM places two tokens, moves one, removes it, reloads to see the other; a character sheet shows none", async ({
    page,
  }) => {
    await signInAs(page, config, gm, campaignUrl(campaignId));
    await openLocationMap(page);

    await clickHexWithTokenTool(page, ALDA, 0);
    await expectTokenInHex(page, ALDA, 0);

    await clickHexWithTokenTool(page, BORIN, 1);
    await expectTokenInHex(page, BORIN, 1);

    // With Alda's token tool armed, clicking another cell moves her
    // placed token there instead of leaving it where it stands.
    await clickHexWithTokenTool(page, ALDA, 2);
    await expectTokenInHex(page, ALDA, 2);
    await expect(tokenOnMap(page, ALDA)).toHaveCount(1);
    await expectTokenInHex(page, BORIN, 1);

    // The move persists: after a reload Alda stands on her new cell.
    await page.reload();
    await openLocationMap(page);
    await expectTokenInHex(page, ALDA, 2);
    await expectTokenInHex(page, BORIN, 1);

    // Clicking the cell a character's token stands on, with the token
    // tool armed for that character, removes it.
    await clickHexWithTokenTool(page, ALDA, 2);
    await expect(tokenOnMap(page, ALDA)).toHaveCount(0);
    await expect(tokenOnMap(page, BORIN)).toBeVisible();

    // The remaining token is still there after a reload.
    await page.reload();
    await openLocationMap(page);
    await expectTokenInHex(page, BORIN, 1);
    await expect(tokenOnMap(page, ALDA)).toHaveCount(0);

    // The same map from a character sheet in this campaign (which sets
    // the same current campaign) shows no tokens at all. The sheet is
    // Alda's owner's: only she can open it.
    await signInAs(page, config, player, `/characters/${aldaId}?tab=location`);
    await expect(page.getByText(LOCATION_NAME).first()).toBeVisible();
    await page.getByText(LOCATION_NAME).first().click();
    await expect(page.locator("polygon.hexagon").first()).toBeVisible();
    await expect(page.locator("g.token")).toHaveCount(0);
  });

  test("a GM places an NPC token, moves it, reloads and sees it on its new cell", async ({
    page,
  }) => {
    await signInAs(page, config, gm, campaignUrl(campaignId));
    await openLocationMap(page);

    // The NPC picker offers the world's NPCs beside the characters.
    await clickHexWithTokenTool(page, NPC_NAME, 3);
    await expectTokenInHex(page, NPC_NAME, 3);

    // With the NPC's token tool armed, clicking another cell moves her
    // placed token there instead of leaving it where it stands.
    await clickHexWithTokenTool(page, NPC_NAME, 4);
    await expectTokenInHex(page, NPC_NAME, 4);
    await expect(tokenOnMap(page, NPC_NAME)).toHaveCount(1);

    // The move persists: after a reload the NPC stands on her new cell.
    await page.reload();
    await openLocationMap(page);
    await expectTokenInHex(page, NPC_NAME, 4);
    await expect(tokenOnMap(page, NPC_NAME)).toHaveCount(1);

    // Clicking the cell the NPC's token stands on, with the token tool
    // armed for her, removes it.
    await clickHexWithTokenTool(page, NPC_NAME, 4);
    await expect(tokenOnMap(page, NPC_NAME)).toHaveCount(0);
  });
});
