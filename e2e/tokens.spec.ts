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
 * Tokens on a location's hex map (tickets #335, #343, #353, #337, #338,
 * #339): a
 * campaign GM places two character tokens from the campaign page's
 * Locations tab, moves one to another cell with the same tool and
 * reloads to see it there, removes it, and reloads to still see the
 * other; the same map on a character sheet's world side shows no
 * tokens, because tokens belong to the campaign page alone. An NPC
 * token is placed the same way from the NPC picker, moved to another
 * cell, and still seen there after a reload. With two signed-in
 * users, a GM's move and removal also reach a player whose map is
 * already open, with no reload (#337), and a player places and moves
 * their own character's token while the GM's open map follows live,
 * with no way to move the GM's NPC token (#338). The GM also places,
 * moves and removes the campaign's party token — within a location
 * and to another location — while a player's open map follows live
 * and the player's picker offers no party token (#339). The GM then
 * assigns the party token to a player, who moves it live; hands it to
 * a second player, who alone can move it and whose name the map shows
 * as holder; and takes it back (#344). Finally the GM flips the token
 * movement switch off and on from the map toolbar: while off, the
 * player's open map shows the locked note and offers no token tool,
 * and while on the player moves their token again (#387).
 *
 * Nothing here may skip: setup throws without a running stack copy, so a
 * misconfigured run fails instead of passing silently.
 */

const LOCATION_NAME = "E2E Token Location";
const SECOND_LOCATION_NAME = "E2E Second Token Location";
const ALDA = "E2E Alda Tokenhero";
const BORIN = "E2E Borin Tokenhero";
const NPC_NAME = "E2E Mira Tokenkeeper";
const CORA = "E2E Cora Tokenhero";

test.describe("tokens on a location map", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let player: E2EPerson;
  let player2: E2EPerson;
  let people: E2EPerson[] = [];
  let campaignId: string;
  let worldId: string;
  let aldaId: string;
  let secondLocationId: string;
  const campaignName = `E2E Tokens ${Date.now()}`;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-tokens-gm");
    player = await createPerson(config, "e2e-tokens-player");
    player2 = await createPerson(config, "e2e-tokens-player2");
    people = [gm, player, player2];
    // Co-op makes the founder a GM of the campaign.
    campaignId = await createCampaignAs(gm, campaignName, "co-op");
    await joinCampaignAs(player, campaignId);
    await joinCampaignAs(player2, campaignId);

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
    secondLocationId = crypto.randomUUID();
    const { error: secondLocationError } = await gm.client
      .from("world_locations")
      .insert({
        id: secondLocationId,
        world_id: worldId,
        name: SECOND_LOCATION_NAME,
        shared_with_players: true,
        show_map: true,
      });
    if (secondLocationError) {
      throw new Error(
        `e2e: could not create second location: ${secondLocationError.message}`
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
    const { error: coraError } = await player2.client
      .from("characters")
      .insert({
        id: crypto.randomUUID(),
        owner_id: player2.userId,
        campaign_id: campaignId,
        world_id: worldId,
        name: CORA,
      });
    if (coraError) {
      throw new Error(
        `e2e: could not create second player character: ${coraError.message}`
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
  // that hexagon's box. Polls like expectTokenInHexSoon below: after a
  // move the token is already visible on its old hex, and a one-shot
  // boundingBox() can land mid re-render of the moved token, where
  // Playwright reports no box for the SVG g (CI run 50657705438,
  // tokens.spec.ts:294). Polling until the centre sits in the target
  // hex keeps the same assertion without racing the re-render.
  async function expectTokenInHex(
    page: Page,
    tokenName: string,
    hexIndex: number
  ) {
    await expect(tokenOnMap(page, tokenName)).toBeVisible();
    await expectTokenInHexSoon(page, tokenName, hexIndex);
  }

  // The token reaches this page's open map live: by default the wait
  // bounds at 6 s, well under the listener's 10 s reconcile tick, so a
  // pass cannot rest on that backstop alone (the #337 live tests). A
  // caller may pass a longer bound only for a sacrificial sighting
  // that makes no live claim (see the second-location leg below).
  async function expectTokenInHexSoon(
    page: Page,
    tokenName: string,
    hexIndex: number,
    timeoutMs = 6_000
  ) {
    await expect
      .poll(
        async () => {
          const hexBox = await page
            .locator("polygon.hexagon")
            .nth(hexIndex)
            .boundingBox();
          const tokenBox = await tokenOnMap(page, tokenName).boundingBox();
          if (!hexBox || !tokenBox) return false;
          const centerX = tokenBox.x + tokenBox.width / 2;
          const centerY = tokenBox.y + tokenBox.height / 2;
          return (
            centerX >= hexBox.x &&
            centerX <= hexBox.x + hexBox.width &&
            centerY >= hexBox.y &&
            centerY <= hexBox.y + hexBox.height
          );
        },
        { timeout: timeoutMs }
      )
      .toBe(true);
  }

  async function openLocationMap(page: Page, locationName = LOCATION_NAME) {
    const sections = page.getByRole("tablist", {
      name: "Campaign sections",
    });
    await sections.getByRole("tab", { name: "Locations" }).click();
    await expect(page.getByText(locationName).first()).toBeVisible();
    await page.getByText(locationName).first().click();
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

  test("a GM moves a token and a player with the map open sees it move without a reload", async ({
    browser,
  }) => {
    const gmContext = await browser.newContext();
    const playerContext = await browser.newContext();
    const gmPage = await gmContext.newPage();
    const playerPage = await playerContext.newPage();
    try {
      await signInAs(gmPage, config, gm, campaignUrl(campaignId));
      await openLocationMap(gmPage);
      await clickHexWithTokenTool(gmPage, ALDA, 5);
      await expectTokenInHex(gmPage, ALDA, 5);

      // The player opens the same shared location and sees the token
      // where it stands; their listener is live from here on.
      await signInAs(playerPage, config, player, campaignUrl(campaignId));
      await openLocationMap(playerPage);
      await expectTokenInHex(playerPage, ALDA, 5);
      // Seeing the placed token means the player's listener has
      // subscribed and fetched; its 10 s reconcile tick runs from
      // there. The elapsed assertions below (mirroring the live
      // tests) keep both legs honest against that tick.
      const playerSawTokenAt = Date.now();

      // The GM moves the token to another cell; the player's open map
      // follows without a reload. Both waits below bound at 6 s, well
      // under the listener's 10 s reconcile tick (RECONCILE_INTERVAL_MS,
      // listenToRows.ts): a longer window could pass on that backstop
      // alone even with live broadcasts broken (PR #562 review round 1).
      await clickHexWithTokenTool(gmPage, ALDA, 6);
      await expectTokenInHex(gmPage, ALDA, 6);
      await expectTokenInHexSoon(playerPage, ALDA, 6);
      expect(Date.now() - playerSawTokenAt).toBeLessThan(10_000);

      // Clicking the cell it now stands on removes it for the player
      // too, again with no reload on either side.
      const removalAt = Date.now();
      await clickHexWithTokenTool(gmPage, ALDA, 6);
      await expect(tokenOnMap(gmPage, ALDA)).toHaveCount(0);
      await expect(tokenOnMap(playerPage, ALDA)).toHaveCount(0, {
        timeout: 6_000,
      });
      expect(Date.now() - removalAt).toBeLessThan(10_000);
    } finally {
      await playerContext.close().catch(() => {});
      await gmContext.close().catch(() => {});
    }
  });

  test("a player places and moves their own token and the GM sees it live; the player cannot move the GM's NPC token", async ({
    browser,
  }) => {
    const gmContext = await browser.newContext();
    const playerContext = await browser.newContext();
    const gmPage = await gmContext.newPage();
    const playerPage = await playerContext.newPage();
    try {
      // The GM places an NPC token the player must not be able to move.
      await signInAs(gmPage, config, gm, campaignUrl(campaignId));
      await openLocationMap(gmPage);
      await clickHexWithTokenTool(gmPage, NPC_NAME, 7);
      await expectTokenInHex(gmPage, NPC_NAME, 7);

      // The player opens the same shared map and sees the NPC token.
      await signInAs(playerPage, config, player, campaignUrl(campaignId));
      await openLocationMap(playerPage);
      await expectTokenInHex(playerPage, NPC_NAME, 7);

      // The player's token picker offers only their own character:
      // no NPC and no other player's character can be armed there, so
      // no tool can move the GM's NPC token. Clicking its hex with
      // the plain cursor moves nothing either.
      await playerPage.getByRole("button", { name: "Place Token" }).click();
      const dialog = playerPage.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(dialog.getByRole("button", { name: ALDA })).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: NPC_NAME })
      ).toHaveCount(0);
      await expect(dialog.getByRole("button", { name: BORIN })).toHaveCount(
        0
      );
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();
      await playerPage.locator("polygon.hexagon").nth(7).click();
      await expectTokenInHex(playerPage, NPC_NAME, 7);

      // The player places their own character's token, which has none
      // in this campaign, and the GM's already-open map sees it live.
      await clickHexWithTokenTool(playerPage, ALDA, 8);
      await expectTokenInHex(playerPage, ALDA, 8);
      await expectTokenInHexSoon(gmPage, ALDA, 8);

      // The player moves it to another cell with the same tool; the
      // GM follows live again, and the NPC token never moved.
      await clickHexWithTokenTool(playerPage, ALDA, 9);
      await expectTokenInHex(playerPage, ALDA, 9);
      await expectTokenInHexSoon(gmPage, ALDA, 9);
      await expectTokenInHex(gmPage, NPC_NAME, 7);

      // Clicking the cell their own token stands on does not remove
      // it for a player: GMs remove tokens.
      await clickHexWithTokenTool(playerPage, ALDA, 9);
      await expectTokenInHex(playerPage, ALDA, 9);
      await expectTokenInHex(gmPage, ALDA, 9);

      // Cleanup: the GM removes both tokens.
      await clickHexWithTokenTool(gmPage, ALDA, 9);
      await expect(tokenOnMap(gmPage, ALDA)).toHaveCount(0);
      await clickHexWithTokenTool(gmPage, NPC_NAME, 7);
      await expect(tokenOnMap(gmPage, NPC_NAME)).toHaveCount(0);
    } finally {
      await playerContext.close().catch(() => {});
      await gmContext.close().catch(() => {});
    }
  });

  test("a GM places and moves the party token and a player sees it move live, then the GM moves it to another location", async ({
    browser,
  }) => {
    const gmContext = await browser.newContext();
    const playerContext = await browser.newContext();
    const gmPage = await gmContext.newPage();
    const playerPage = await playerContext.newPage();
    try {
      // The GM places the campaign's party token from the picker,
      // beside the characters and NPCs.
      await signInAs(gmPage, config, gm, campaignUrl(campaignId));
      await openLocationMap(gmPage);
      await clickHexWithTokenTool(gmPage, "Party", 5);
      await expectTokenInHex(gmPage, "Party", 5);
      await expect(tokenOnMap(gmPage, "Party")).toHaveCount(1);

      // The player opens the same shared map and sees it there; their
      // listener is live from here on.
      await signInAs(playerPage, config, player, campaignUrl(campaignId));
      await openLocationMap(playerPage);
      await expectTokenInHex(playerPage, "Party", 5);
      // Seeing the placed token means the player's listener has
      // subscribed and fetched; its 10 s reconcile tick runs from
      // there, so the elapsed assertions below keep the live legs
      // honest against that tick (as in the #337 tests).
      const playerSawPartyAt = Date.now();

      // The player's token picker offers no party token: only GMs
      // place or move it, until a later ticket hands it over.
      await playerPage.getByRole("button", { name: "Place Token" }).click();
      const dialog = playerPage.getByRole("dialog");
      await expect(dialog).toBeVisible();
      await expect(
        dialog.getByRole("button", { name: "Party" })
      ).toHaveCount(0);
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await expect(dialog).toBeHidden();

      // The GM moves the party token to another cell; the player's
      // open map follows without a reload.
      await clickHexWithTokenTool(gmPage, "Party", 6);
      await expectTokenInHex(gmPage, "Party", 6);
      await expect(tokenOnMap(gmPage, "Party")).toHaveCount(1);
      await expectTokenInHexSoon(playerPage, "Party", 6);
      expect(Date.now() - playerSawPartyAt).toBeLessThan(10_000);

      // The GM opens the world's other shared location and puts the
      // party token on a cell there: it moves between locations, so
      // the player's map of the first location drops it live. The
      // wait pins this location's first token fetch: until it lands
      // the map holds no token bucket for the location and a token
      // click is dropped, so clicking on the bare hexagon appearing
      // would race the listener.
      const secondLocationTokens = gmPage.waitForResponse(
        (response) =>
          response.request().method() === "GET" &&
          response.url().includes("/rest/v1/tokens") &&
          response.url().includes(`location_id=eq.${secondLocationId}`),
        { timeout: 10_000 }
      );
      await openLocationMap(gmPage, SECOND_LOCATION_NAME);
      await secondLocationTokens;
      await expect(tokenOnMap(gmPage, "Party")).toHaveCount(0);
      const crossLocationAt = Date.now();
      await clickHexWithTokenTool(gmPage, "Party", 0);
      await expectTokenInHex(gmPage, "Party", 0);
      await expect(tokenOnMap(gmPage, "Party")).toHaveCount(1);
      await expect(tokenOnMap(playerPage, "Party")).toHaveCount(0, {
        timeout: 6_000,
      });
      expect(Date.now() - crossLocationAt).toBeLessThan(10_000);

      // The player opens the second location and sees the party
      // token standing there; still exactly one in the campaign.
      await openLocationMap(playerPage, SECOND_LOCATION_NAME);
      await expectTokenInHex(playerPage, "Party", 0);

      // Seeing it there only proves this location's listener fetched:
      // listenToRows also fetches on a failed channel join, before
      // the subscription is live, so a broadcast in that gap is missed
      // until the 10 s reconcile tick (review round 1: the removal leg
      // timed out at 6 s). One proving move is not enough either —
      // that move can itself land in the gap (CI run 49928963339
      // timed out on exactly it, same assertion having failed
      // pre-#341 on #339). So the GM first makes a sacrificial move
      // and waits on a reconcile-scale bound (15 s, no live claim):
      // seeing it means the join/retry has had its window to settle.
      // Only then does a second, timed move prove liveness within
      // the 6 s bound, so the removal leg below is a live assertion,
      // not a race against the join.
      await clickHexWithTokenTool(gmPage, "Party", 1);
      await expectTokenInHex(gmPage, "Party", 1);
      await expect(tokenOnMap(gmPage, "Party")).toHaveCount(1);
      await expectTokenInHexSoon(playerPage, "Party", 1, 15_000);

      const secondLocationLiveAt = Date.now();
      await clickHexWithTokenTool(gmPage, "Party", 2);
      await expectTokenInHex(gmPage, "Party", 2);
      await expect(tokenOnMap(gmPage, "Party")).toHaveCount(1);
      await expectTokenInHexSoon(playerPage, "Party", 2);
      expect(Date.now() - secondLocationLiveAt).toBeLessThan(10_000);

      // Clicking the cell it stands on removes it for the GM, and the
      // player's open map follows with no reload.
      const removalAt = Date.now();
      await clickHexWithTokenTool(gmPage, "Party", 2);
      await expect(tokenOnMap(gmPage, "Party")).toHaveCount(0);
      await expect(tokenOnMap(playerPage, "Party")).toHaveCount(0, {
        timeout: 6_000,
      });
      expect(Date.now() - removalAt).toBeLessThan(10_000);
    } finally {
      await playerContext.close().catch(() => {});
      await gmContext.close().catch(() => {});
    }
  });

  test("a GM assigns the party token to a player who moves it live, hands it to a second player, then takes it back", async ({
    browser,
  }) => {
    const gmContext = await browser.newContext();
    const playerContext = await browser.newContext();
    const player2Context = await browser.newContext();
    const gmPage = await gmContext.newPage();
    const playerPage = await playerContext.newPage();
    const player2Page = await player2Context.newPage();
    try {
      // The GM places the party token; nobody holds it yet, so its
      // label is plain "Party" on every open map.
      await signInAs(gmPage, config, gm, campaignUrl(campaignId));
      await openLocationMap(gmPage);
      await clickHexWithTokenTool(gmPage, "Party", 5);
      await expectTokenInHex(gmPage, "Party", 5);

      await signInAs(playerPage, config, player, campaignUrl(campaignId));
      await openLocationMap(playerPage);
      await expectTokenInHex(playerPage, "Party", 5);
      await signInAs(player2Page, config, player2, campaignUrl(campaignId));
      await openLocationMap(player2Page);
      await expectTokenInHex(player2Page, "Party", 5);
      // Both players' listeners are live from here: waiting out a
      // holder move on each open map proves it within the 6 s bound.
      const assignHolder = async (holderTag: string) => {
        await gmPage
          .getByRole("combobox", { name: "Party token holder" })
          .click();
        // Exact: the two player tags are prefixes of each other, so a
        // substring role name matches both options.
        await gmPage
          .getByRole("option", { name: holderTag, exact: true })
          .click();
      };
      const armPartyTool = async (page: Page) => {
        await page.getByRole("button", { name: "Place Token" }).click();
        const dialog = page.getByRole("dialog");
        await expect(dialog).toBeVisible();
        await dialog.getByRole("button", { name: "Party" }).click();
        await expect(dialog).toBeHidden();
      };

      // The GM assigns the party token to the first player; the maps
      // show the first player's name as holder, live.
      await assignHolder(player.tag);
      await expect(
        tokenOnMap(gmPage, `Party (${player.tag})`)
      ).toBeVisible({ timeout: 6_000 });
      await expect(
        tokenOnMap(playerPage, `Party (${player.tag})`)
      ).toBeVisible({ timeout: 6_000 });
      await expect(
        tokenOnMap(player2Page, `Party (${player.tag})`)
      ).toBeVisible({ timeout: 6_000 });

      // The holder moves it with the party tool; the GM's and the
      // second player's open maps follow live, still naming the
      // first player as holder.
      await clickHexWithTokenTool(playerPage, "Party", 6);
      await expectTokenInHex(playerPage, "Party", 6);
      await expectTokenInHexSoon(gmPage, "Party", 6);
      await expectTokenInHexSoon(player2Page, "Party", 6);
      await expect(
        tokenOnMap(gmPage, `Party (${player.tag})`)
      ).toBeVisible({ timeout: 6_000 });

      // Arm the first player's party tool again, then the GM hands
      // the token to the second player: with the tool still armed,
      // the first player's drag is refused and it stays put, while
      // every map now names the second player as holder.
      await armPartyTool(playerPage);
      await assignHolder(player2.tag);
      await expect(
        tokenOnMap(gmPage, `Party (${player2.tag})`)
      ).toBeVisible({ timeout: 6_000 });
      // The first player's own map must name the second player too
      // before the refused click: until it does, that page still
      // shows its player as holder and the click is not the refusal
      // under test.
      await expect(
        tokenOnMap(playerPage, `Party (${player2.tag})`)
      ).toBeVisible({ timeout: 6_000 });
      await playerPage.locator("polygon.hexagon").nth(7).click();
      await expectTokenInHex(playerPage, "Party", 6);
      await expectTokenInHex(gmPage, "Party", 6);
      // Disarm: the Place Token toggle is still selected, so clicking
      // it again clears the tool (exclusive group passes null) and no
      // chooser opens.
      await playerPage.getByRole("button", { name: "Place Token" }).click();

      // The second player moves it; the GM sees it live and the map
      // shows the second player's name as holder.
      await clickHexWithTokenTool(player2Page, "Party", 7);
      await expectTokenInHex(player2Page, "Party", 7);
      await expectTokenInHex(player2Page, `Party (${player2.tag})`, 7);
      await expectTokenInHexSoon(gmPage, "Party", 7);
      await expectTokenInHexSoon(playerPage, "Party", 7);
      await expect(
        tokenOnMap(gmPage, `Party (${player2.tag})`)
      ).toBeVisible({ timeout: 6_000 });

      // Arm the second player's party tool, then the GM takes the
      // token back: the second player's drag is refused again, and
      // no holder is named.
      await armPartyTool(player2Page);
      await gmPage
        .getByRole("combobox", { name: "Party token holder" })
        .click();
      await gmPage
        .getByRole("option", { name: "No player (GM moves it)" })
        .click();
      await expect(tokenOnMap(gmPage, `Party (${player2.tag})`)).toHaveCount(
        0,
        { timeout: 6_000 }
      );
      // As above: the second player's own map must have dropped the
      // holder label before its refused click.
      await expect(
        tokenOnMap(player2Page, `Party (${player2.tag})`)
      ).toHaveCount(0, { timeout: 6_000 });
      await player2Page.locator("polygon.hexagon").nth(8).click();
      await expectTokenInHex(player2Page, "Party", 7);
      await expectTokenInHex(gmPage, "Party", 7);
      await player2Page.getByRole("button", { name: "Place Token" }).click();

      // Cleanup: the GM removes the party token.
      await clickHexWithTokenTool(gmPage, "Party", 7);
      await expect(tokenOnMap(gmPage, "Party")).toHaveCount(0);
      await expect(tokenOnMap(playerPage, "Party")).toHaveCount(0, {
        timeout: 6_000,
      });
      await expect(tokenOnMap(player2Page, "Party")).toHaveCount(0, {
        timeout: 6_000,
      });
    } finally {
      await player2Context.close().catch(() => {});
      await playerContext.close().catch(() => {});
      await gmContext.close().catch(() => {});
    }
  });

  test("a GM turns player token movement off and on live: the player sees the locked note and cannot drag while off, and moves again when it is back on", async ({
    browser,
  }) => {
    const gmContext = await browser.newContext();
    const playerContext = await browser.newContext();
    const gmPage = await gmContext.newPage();
    const playerPage = await playerContext.newPage();
    try {
      await signInAs(gmPage, config, gm, campaignUrl(campaignId));
      await openLocationMap(gmPage);
      await signInAs(playerPage, config, player, campaignUrl(campaignId));
      await openLocationMap(playerPage);

      // The player places their own token, and the GM's open map sees
      // it live, so both listeners are proven live before the switch
      // legs below.
      await clickHexWithTokenTool(playerPage, ALDA, 10);
      await expectTokenInHex(playerPage, ALDA, 10);
      await expectTokenInHexSoon(gmPage, ALDA, 10);

      // The player arms their token tool before the lock, so the
      // locked leg below also proves an already-armed drag is refused.
      await playerPage.getByRole("button", { name: "Place Token" }).click();
      const armDialog = playerPage.getByRole("dialog");
      await expect(armDialog).toBeVisible();
      await armDialog.getByRole("button", { name: ALDA }).click();
      await expect(armDialog).toBeHidden();

      // The GM's switch starts on, and the player has no locked note.
      const movementSwitch = gmPage.getByRole("checkbox", {
        name: "Players can move tokens",
      });
      await expect(movementSwitch).toBeChecked();
      await expect(
        playerPage.getByText("Token movement locked by the GM")
      ).toHaveCount(0);

      // The GM turns token movement off; the player's already-open
      // map shows the locked note with no reload, and offers no token
      // tool to drag with.
      await movementSwitch.click();
      await expect(movementSwitch).not.toBeChecked();
      await expect(
        playerPage.getByText("Token movement locked by the GM")
      ).toBeVisible({ timeout: 6_000 });
      await expect(
        playerPage.getByRole("button", { name: "Place Token" })
      ).toHaveCount(0);
      await expectTokenInHex(playerPage, ALDA, 10);

      // Even with the token tool armed from before the flip, the
      // player's drag to another cell is refused and it stays put.
      await playerPage.locator("polygon.hexagon").nth(13).click();
      await expectTokenInHex(playerPage, ALDA, 10);
      await expectTokenInHex(gmPage, ALDA, 10);

      // The GM still moves the player's token while movement is
      // locked for players, and the player's map follows live.
      await clickHexWithTokenTool(gmPage, ALDA, 11);
      await expectTokenInHex(gmPage, ALDA, 11);
      await expectTokenInHexSoon(playerPage, ALDA, 11);

      // The GM turns movement back on; the note goes and the player
      // drags their token again, seen live by the GM.
      await movementSwitch.click();
      await expect(movementSwitch).toBeChecked();
      await expect(
        playerPage.getByText("Token movement locked by the GM")
      ).toHaveCount(0, { timeout: 6_000 });
      // The tool armed before the lock is still armed, so disarm it
      // (clicking the selected toggle clears it) before re-arming
      // through the picker below.
      await playerPage.getByRole("button", { name: "Place Token" }).click();
      await clickHexWithTokenTool(playerPage, ALDA, 12);
      await expectTokenInHex(playerPage, ALDA, 12);
      await expectTokenInHexSoon(gmPage, ALDA, 12);

      // Cleanup: the GM removes the token.
      await clickHexWithTokenTool(gmPage, ALDA, 12);
      await expect(tokenOnMap(gmPage, ALDA)).toHaveCount(0);
    } finally {
      await playerContext.close().catch(() => {});
      await gmContext.close().catch(() => {});
    }
  });
});
