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
 * The journey prompt (spec #249, ticket #346): the mounted Frontier
 * ruleset sets the `journey prompt` setting to every 2 hexes naming
 * its oath move (supabase/site/config/rulesets/frontier.json, served
 * by the stack template's mounted rulesets the way the
 * mounted-rulesets spec relies on) — never a test-only code path.
 * The GM hands the party token to a player, who moves it 2 hexes on a
 * shared location map; exactly one prompt naming the move appears in the in-character
 * channel for a second user, carrying the move id as a structured
 * field and no roll, posted by the mover's client alone. The counter
 * resets to 0 (#341), so one more hex does not post again. The prompt's
 * roll button (#342) opens the move for the clicker — the player with
 * their active character (the mounted oath move is rollable on grit,
 * so their dialog carries their Grit roller and rolling from it posts)
 * and the GM with no character (the stat by name only) — and the click
 * itself posts no roll until they roll.
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const LOCATION_NAME = "E2E Journey Location";
const MOVE_ID = "move:frontier/frontier_moves/swear_an_oath";
const PROMPT_TEXT = "Journey prompt: roll Swear a Frontier Oath.";
const MOVE_TEXT =
  "When you swear a frontier oath, write down what you will not yield.";
const HERO_NAME = "E2E Journey Hero";

test.describe("journey prompt on the party token", () => {
  let config: StackConfig;
  let gm: E2EPerson;
  let player: E2EPerson;
  let people: E2EPerson[] = [];
  let campaignId: string;
  let worldId: string;
  const campaignName = `E2E Journey ${Date.now()}`;

  test.beforeAll(async () => {
    config = stackConfig();
    gm = await createPerson(config, "e2e-journey-gm");
    player = await createPerson(config, "e2e-journey-player");
    people = [gm, player];
    // Co-op makes the founder a GM; the campaign plays by the
    // mounted Frontier ruleset, whose journey prompt is every 2
    // hexes for its oath move.
    campaignId = await createCampaignAs(
      gm,
      campaignName,
      "co-op",
      "frontier"
    );
    await joinCampaignAs(player, campaignId);

    worldId = crypto.randomUUID();
    const { error: worldError } = await gm.client.from("worlds").insert({
      id: worldId,
      name: "E2E Journey world",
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
    // The player's one active campaign character (#342): the journey
    // prompt's roll button opens the move for them in their session.
    const { error: heroError } = await player.client
      .from("characters")
      .insert({
        id: crypto.randomUUID(),
        owner_id: player.userId,
        campaign_id: campaignId,
        world_id: worldId,
        ruleset_id: "frontier",
        name: HERO_NAME,
        stats: { grit: 3 },
      });
    if (heroError) {
      throw new Error(
        `e2e: could not create player character: ${heroError.message}`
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

  function tokenOnMap(page: Page, tokenName: string) {
    return page.locator("g.token").filter({ hasText: tokenName });
  }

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

  async function clickHexWithPartyTool(page: Page, hexIndex: number) {
    await page.getByRole("button", { name: "Place Token" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: "Party" }).click();
    await page.locator("polygon.hexagon").nth(hexIndex).click();
  }

  // This campaign's channel ids: both database searches below stay
  // inside them.
  async function campaignChannelIds(): Promise<string[]> {
    const { data: channels, error: channelError } = await gm.client
      .from("chat_channels")
      .select("id")
      .eq("campaign_id", campaignId);
    if (channelError) {
      throw new Error(
        `e2e: could not read campaign channels: ${channelError.message}`
      );
    }
    return (channels ?? []).map((channel: { id: string }) => channel.id);
  }

  // The journey prompt rows the database holds for this campaign's
  // move: the structured field, never the text, is what counts, and
  // the search stays inside this campaign's channels.
  async function promptPosts() {
    const channelIds = await campaignChannelIds();
    if (channelIds.length === 0) {
      return [];
    }
    const { data, error } = await gm.client
      .from("chat_posts")
      .select(
        "id, text, author_id, speaker_character_id, speaker_npc_id, roll, journey_prompt_move_id"
      )
      .in("channel_id", channelIds)
      .eq("journey_prompt_move_id", MOVE_ID);
    if (error) {
      throw new Error(`e2e: could not read journey prompts: ${error.message}`);
    }
    return data ?? [];
  }

  // Roll posts in this campaign's channels: opening the prompt's
  // button must post none (#342) — the app never rolls by itself.
  async function rollPostCount(): Promise<number> {
    const channelIds = await campaignChannelIds();
    if (channelIds.length === 0) {
      return 0;
    }
    const { data, error } = await gm.client
      .from("chat_posts")
      .select("id")
      .in("channel_id", channelIds)
      .not("roll", "is", null);
    if (error) {
      throw new Error(`e2e: could not read roll posts: ${error.message}`);
    }
    return (data ?? []).length;
  }

  async function journeyCounter(): Promise<number | null> {
    const { data, error } = await gm.client
      .from("campaigns")
      .select("journey_counter")
      .eq("id", campaignId)
      .single();
    if (error) {
      throw new Error(`e2e: could not read journey counter: ${error.message}`);
    }
    return (data as { journey_counter: number }).journey_counter;
  }

  test("moving the party token N hexes posts one prompt naming the move for a second user, and one more hex does not post again", async ({
    browser,
  }) => {
    // Reduced motion skips the 3D dice, so the player's roll from the
    // opened dialog resolves immediately.
    const gmContext = await browser.newContext({ reducedMotion: "reduce" });
    const playerContext = await browser.newContext({
      reducedMotion: "reduce",
    });
    const gmPage = await gmContext.newPage();
    const playerPage = await playerContext.newPage();
    try {
      await signInAs(gmPage, config, gm, campaignUrl(campaignId));
      await signInAs(playerPage, config, player, campaignUrl(campaignId));

      // The GM places the party token, hands it to the player as its
      // holder, and rests on the Chat tab's starting in-character
      // channel: the second user watching the prompt arrive live.
      await openLocationMap(gmPage);
      await clickHexWithPartyTool(gmPage, 5);
      await expectTokenInHex(gmPage, "Party", 5);
      await gmPage
        .getByRole("combobox", { name: "Party token holder" })
        .click();
      await gmPage
        .getByRole("option", { name: player.tag, exact: true })
        .click();
      await expect(
        tokenOnMap(gmPage, `Party (${player.tag})`)
      ).toBeVisible({ timeout: 6_000 });
      await gmPage.getByRole("tab", { name: "Chat" }).click();
      await expect(
        gmPage.getByRole("button", { name: "# In character" }).first()
      ).toBeVisible();

      // The holder opens the same map and moves the party token two
      // hexes along the first row: hexes 5 -> 7 is the setting's N,
      // so the counter resets and only this mover's client posts.
      await openLocationMap(playerPage);
      await expectTokenInHex(playerPage, `Party (${player.tag})`, 5);
      await clickHexWithPartyTool(playerPage, 7);
      await expectTokenInHex(playerPage, `Party (${player.tag})`, 7);

      // Exactly one prompt naming the move reaches the second user's
      // in-character channel live, with no reload.
      const prompt = gmPage.getByText(PROMPT_TEXT);
      await expect(prompt).toBeVisible();
      await expect(prompt).toHaveCount(1);

      // The one prompt row carries the move id structured, no roll,
      // and no character or NPC speaker: the holder's own post.
      await expect.poll(async () => (await promptPosts()).length).toBe(1);
      const [posted] = await promptPosts();
      expect(posted.journey_prompt_move_id).toBe(MOVE_ID);
      expect(posted.roll).toBeNull();
      expect(posted.speaker_character_id).toBeNull();
      expect(posted.speaker_npc_id).toBeNull();
      expect(posted.author_id).toBe(player.userId);
      expect(posted.text).toBe(PROMPT_TEXT);

      // The counter reset to 0 with the prompt (#341).
      await expect.poll(async () => journeyCounter()).toBe(0);

      // The prompt's roll button (#342) opens the move in the clicker's
      // own session, exactly as the moves list would, and posts no
      // roll: the player still decides and rolls. The player has an
      // active character in the campaign (in their party panel), so
      // their dialog carries their own Grit roller (+3 from the
      // character) — and rolling from it posts their roll. The GM has
      // no character there, so their dialog shows the stat by name
      // only, with no roller and no Adds, and their click posts none.
      const rollsBefore = await rollPostCount();
      await playerPage.getByRole("tab", { name: "Chat" }).click();
      await expect(playerPage.getByText(HERO_NAME).first()).toBeVisible();
      const playerRoll = playerPage.getByRole("button", {
        name: "Roll Swear a Frontier Oath",
      });
      await expect(playerRoll).toBeVisible();
      await playerRoll.click();
      const playerDialog = playerPage.getByRole("dialog");
      await expect(playerDialog).toBeVisible();
      await expect(playerDialog.getByText(MOVE_TEXT)).toBeVisible();
      const gritRoll = playerDialog.getByRole("button", {
        name: /^Roll Grit \+3\b/,
      });
      await expect(gritRoll).toBeVisible();
      await expect(playerDialog.getByText("Adds")).toBeVisible();
      expect(await rollPostCount()).toBe(rollsBefore);
      await gritRoll.click();
      await expect.poll(async () => rollPostCount()).toBe(rollsBefore + 1);
      await expect.poll(async () => (await promptPosts()).length).toBe(1);
      await playerDialog
        .getByRole("button", { name: "Close Dialog" })
        .click();
      await expect(playerDialog).toHaveCount(0);

      const gmRoll = gmPage.getByRole("button", {
        name: "Roll Swear a Frontier Oath",
      });
      await expect(gmRoll).toBeVisible();
      await gmRoll.click();
      const gmDialog = gmPage.getByRole("dialog");
      await expect(gmDialog).toBeVisible();
      await expect(gmDialog.getByText(MOVE_TEXT)).toBeVisible();
      await expect(gmDialog.getByText("grit", { exact: true })).toBeVisible();
      await expect(
        gmDialog.getByRole("button", { name: /^Roll Grit\b/ })
      ).toHaveCount(0);
      await expect(gmDialog.getByText("Adds")).toHaveCount(0);
      expect(await rollPostCount()).toBe(rollsBefore + 1);
      await expect.poll(async () => (await promptPosts()).length).toBe(1);
      await gmDialog.getByRole("button", { name: "Close Dialog" }).click();
      await expect(gmDialog).toHaveCount(0);

      // Back on the map for the next move: the holder reopens it.
      await openLocationMap(playerPage);

      // One more hex (7 -> 8) only takes the fresh counter to 1:
      // no second prompt appears, for either user.
      await clickHexWithPartyTool(playerPage, 8);
      await expectTokenInHex(playerPage, `Party (${player.tag})`, 8);
      await expect.poll(async () => journeyCounter()).toBe(1);
      await gmPage.waitForTimeout(2_000);
      await expect(prompt).toHaveCount(1);
      await expect.poll(async () => (await promptPosts()).length).toBe(1);

      // The prompt is the holder's own post: they may edit its text,
      // but the structured move id is pinned at posting — rewriting
      // it to another move is refused by the database.
      const [promptRow] = await promptPosts();
      const { error: promptEditError } = await player.client
        .from("chat_posts")
        .update({ journey_prompt_move_id: "move:frontier/other" })
        .eq("id", promptRow.id);
      expect(promptEditError).not.toBeNull();
      const { error: textEditError } = await player.client
        .from("chat_posts")
        .update({ text: PROMPT_TEXT })
        .eq("id", promptRow.id);
      expect(textEditError).toBeNull();
    } finally {
      await playerContext.close().catch(() => {});
      await gmContext.close().catch(() => {});
    }
  });
});
