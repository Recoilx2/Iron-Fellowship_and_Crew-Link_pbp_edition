import type { Page } from "@playwright/test";
import { test, expect } from "./test";
import {
  adminClient,
  campaignUrl,
  createPerson,
  deleteCampaignAsAdmin,
  deletePerson,
  joinCampaignAs,
  signInAs,
  stackConfig,
  type E2EPerson,
  type StackConfig,
} from "./fixtures";
import { shareAdventure } from "./adventureSharing";
import { startCampaignFromPlaysetThroughSteps } from "./playsetStartSteps";

/**
 * Starting a campaign from any playset's page (#391, spec #250),
 * through the New campaign steps (#746): a second signed-in user
 * (not the playset's creator) opens Start campaign in the playset
 * header — the steps name the adventure and start on its suggested
 * Starforged rules — fills them in and lands on the new campaign,
 * where the copied NPC shows. Editing the copied NPC's voice
 * leaves the playset's NPC unchanged. The playset's random tables copy
 * too (#372), and so do its story's chapters and scenes (#819, #851):
 * the GM rolls the copied table from the campaign's oracles list, then
 * finds the copied chapter, in story order with each scene upcoming,
 * on the new world's Story tab. A second test proves a
 * hand-added NPC left hidden from players copies into the new
 * campaign hidden: its GM finds it, a player does not (#746).
 *
 * Nothing here may skip: setup throws without a running stack copy.
 */

const stamp = Date.now();
const playsetName = `E2E Start From Playset ${stamp}`;
const npcName = `E2E Copied Harbour Master ${stamp}`;
const originalVoice = `E2E original voice ${stamp}`;
const editedVoice = `E2E edited voice ${stamp} speaks in short, clipped sentences`;
const campaignName = `E2E Started Campaign ${stamp}`;
const tableName = `E2E Copied Weather ${stamp}`;
const calmResult = `Calm ${stamp}`;
const stormResult = `Storm ${stamp}`;
const firstSceneTitle = `E2E copied scene one ${stamp}`;
const secondSceneTitle = `E2E copied scene two ${stamp}`;
const chapterTitle = `E2E copied chapter ${stamp}`;
const sceneStakes = `E2E what the harbour costs ${stamp}`;
const sceneOpening = `E2E the bell tolls at dawn ${stamp}`;
const hiddenPlaysetName = `E2E Hand Hidden Playset ${stamp}`;
const hiddenCampaignName = `E2E Hand Hidden Campaign ${stamp}`;
const hiddenNpcName = `E2E Hand Hidden Keeper ${stamp}`;
const sharedNpcName = `E2E Shared Harbour Voice ${stamp}`;

test.describe("start a campaign from a playset", () => {
  let config: StackConfig;
  let creator: E2EPerson;
  let secondGm: E2EPerson;
  let playsetId: string;
  let npcId: string;
  let campaignId: string | undefined;
  let worldId: string | undefined;
  let player: E2EPerson;
  let hiddenPlaysetId: string;
  let hiddenCampaignId: string | undefined;
  let hiddenWorldId: string | undefined;

  test.beforeAll(async () => {
    config = stackConfig();
    creator = await createPerson(config, "e2e-start-from-playset-creator");
    secondGm = await createPerson(config, "e2e-start-from-playset-gm");
    player = await createPerson(config, "e2e-start-from-playset-player");

    const failOn = (what: string, message: string | undefined) => {
      if (message) {
        throw new Error(`e2e: could not insert ${what}: ${message}`);
      }
    };

    const playset = await creator.client
      .from("playsets")
      .insert({
        name: playsetName,
        creator: creator.userId,
        suggested_ruleset_id: "starforged",
      })
      .select("id")
      .single();
    failOn("playset", playset.error?.message);
    playsetId = playset.data!.id;
    await shareAdventure(config, playsetId);

    const npc = await creator.client
      .from("playset_npcs")
      .insert({
        playset_id: playsetId,
        name: npcName,
        voice: originalVoice,
        shared_with_players: true,
      })
      .select("id")
      .single();
    failOn("NPC", npc.error?.message);
    npcId = npc.data!.id;

    // A shared random table the new campaign's GM rolls from its
    // oracles list once copied (#372).
    const table = await creator.client
      .from("playset_random_tables")
      .insert({
        playset_id: playsetId,
        name: tableName,
        shared_with_players: true,
        die_size: 6,
        rows: [
          { low: 1, high: 3, result: calmResult },
          { low: 4, high: 6, result: stormResult },
        ],
      })
      .select("id")
      .single();
    failOn("random table", table.error?.message);

    // The adventure's story: one chapter holding two scenes, seeded out
    // of order (every row carries every column, as PostgREST unions
    // keys across a multi-row insert). Starting a campaign copies the
    // chapter and its scenes into the new world, in story order, each
    // scene upcoming with no outcome (#819).
    const chapter = await creator.client
      .from("playset_chapters")
      .insert({
        playset_id: playsetId,
        title: chapterTitle,
        summary: "",
        sort_order: 0,
      })
      .select("id")
      .single();
    failOn("chapter", chapter.error?.message);
    const chapterId = chapter.data!.id;
    const scenes = await creator.client.from("playset_scenes").insert([
      {
        playset_id: playsetId,
        chapter_id: chapterId,
        sort_order: 20,
        title: secondSceneTitle,
        opening: "",
        stakes: "",
        intent: "The harbour darkens.",
        notes: "",
      },
      {
        playset_id: playsetId,
        chapter_id: chapterId,
        sort_order: 10,
        title: firstSceneTitle,
        opening: sceneOpening,
        stakes: sceneStakes,
        intent: "The bell tolls first.",
        notes: "",
      },
    ]);
    failOn("scenes", scenes.error?.message);

    // The hidden-item test's playset (#746): one shared NPC, the
    // positive control a player sees; the hidden NPC is added by
    // hand in the test itself.
    const hiddenPlayset = await creator.client
      .from("playsets")
      .insert({ name: hiddenPlaysetName, creator: creator.userId })
      .select("id")
      .single();
    failOn("hidden-item playset", hiddenPlayset.error?.message);
    hiddenPlaysetId = hiddenPlayset.data!.id;
    const sharedNpc = await creator.client
      .from("playset_npcs")
      .insert({
        playset_id: hiddenPlaysetId,
        name: sharedNpcName,
        shared_with_players: true,
      })
      .select("id")
      .single();
    failOn("shared NPC", sharedNpc.error?.message);
  });

  test.afterAll(async () => {
    if (config && campaignId) {
      // Capture the copied world before deleting the campaign, in case
      // the test failed before the poll helper read it (#391 review).
      if (!worldId) {
        const { data } = await adminClient(config)
          .from("campaigns")
          .select("world_id")
          .eq("id", campaignId)
          .maybeSingle();
        worldId = data?.world_id ?? undefined;
      }
      await deleteCampaignAsAdmin(config, campaignId).catch(() => {});
    }
    if (config && worldId) {
      await adminClient(config).from("worlds").delete().eq("id", worldId);
    }
    if (config && playsetId) {
      await adminClient(config).from("playsets").delete().eq("id", playsetId);
    }
    if (config && hiddenCampaignId) {
      if (!hiddenWorldId) {
        const { data } = await adminClient(config)
          .from("campaigns")
          .select("world_id")
          .eq("id", hiddenCampaignId)
          .maybeSingle();
        hiddenWorldId = data?.world_id ?? undefined;
      }
      await deleteCampaignAsAdmin(config, hiddenCampaignId).catch(() => {});
    }
    if (config && hiddenWorldId) {
      await adminClient(config).from("worlds").delete().eq("id", hiddenWorldId);
    }
    if (config && hiddenPlaysetId) {
      await adminClient(config)
        .from("playsets")
        .delete()
        .eq("id", hiddenPlaysetId);
    }
    if (creator) {
      await deletePerson(config, creator.userId).catch(() => {});
    }
    if (secondGm) {
      await deletePerson(config, secondGm.userId).catch(() => {});
    }
    if (player) {
      await deletePerson(config, player.userId).catch(() => {});
    }
  });

  async function openCopiedNPC(page: Page) {
    const sections = page.getByRole("tablist", {
      name: "Campaign sections",
    });
    await expect(
      sections.getByRole("tab", { name: "NPCs", exact: true })
    ).toBeVisible();
    await sections.getByRole("tab", { name: "NPCs", exact: true }).click();
    await expect(page.getByText(npcName)).toBeVisible();
    await page.getByText(npcName).first().click();
    const voice = page.getByLabel("Voice", { exact: true });
    await expect(voice).toBeVisible();
    return voice;
  }

  async function savedCopiedVoice(): Promise<string> {
    const { data: campaign, error: campaignError } = await secondGm.client
      .from("campaigns")
      .select("world_id")
      .eq("id", campaignId!)
      .single();
    expect(campaignError).toBeNull();
    worldId = campaign?.world_id as string;
    const { data, error } = await secondGm.client
      .from("world_npcs")
      .select("voice")
      .eq("world_id", worldId)
      .single();
    expect(error).toBeNull();
    return (data?.voice as string | null) ?? "";
  }

  test("a second GM starts a campaign from someone else's playset, edits the copied NPC, and the playset's NPC is unchanged", async ({
    page,
  }) => {
    await signInAs(page, config, secondGm, `/playsets/${playsetId}`);

    await expect(
      page.getByRole("heading", { name: playsetName, exact: true })
    ).toBeVisible();
    // Start campaign opens the steps naming the adventure, on its
    // suggested Starforged rules with the adventure chosen (#746).
    campaignId = await startCampaignFromPlaysetThroughSteps(page, {
      campaignName,
      playsetName,
      rulesetChecked: "Starforged",
    });
    const { data: startedCampaign, error: startedError } =
      await secondGm.client
        .from("campaigns")
        .select("type,ruleset_id")
        .eq("id", campaignId)
        .single();
    expect(startedError).toBeNull();
    expect(startedCampaign?.type).toBe("guided");
    expect(startedCampaign?.ruleset_id).toBe("starforged");

    // The copied NPC is there, carrying the playset NPC's voice.
    const voice = await openCopiedNPC(page);
    await expect(voice).toHaveValue(originalVoice);

    // Editing the copy saves to the campaign's world...
    await voice.fill(editedVoice);
    await expect
      .poll(() => savedCopiedVoice(), { timeout: 30000 })
      .toBe(editedVoice);

    // ...and leaves the playset's NPC exactly as it was.
    const { data, error } = await adminClient(config)
      .from("playset_npcs")
      .select("voice")
      .eq("id", npcId)
      .single();
    expect(error).toBeNull();
    expect(data?.voice).toBe(originalVoice);

    // The copied random table rolls from the new campaign's oracles
    // list and posts its result to chat (#372). The Oracles button
    // sits on the campaign's Chat view, not on the NPC detail the
    // voice edit left open, so reopen the campaign first (the same
    // entry the world-random-tables spec rolls from).
    await signInAs(page, config, secondGm, `/campaigns/${campaignId}`);
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();
    await page.getByRole("button", { name: "Oracles", exact: true }).click();
    const oracles = page.getByRole("dialog");
    await expect(oracles).toBeVisible();
    await oracles.getByPlaceholder("Search oracles").fill(tableName);
    await expect(oracles.getByText(tableName)).toBeVisible();
    await oracles.getByText(tableName).click();
    await expect(oracles).toHaveCount(0);
    await expect(page.getByText("Rolled. Add text, then send.")).toBeVisible();
    const message = `Copied weather over the harbour ${stamp}`;
    await page.getByRole("textbox", { name: /Post in #/ }).fill(message);
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText(message)).toBeVisible();
    await expect(
      page.getByText(new RegExp(`${calmResult}|${stormResult}`)).first()
    ).toBeVisible();

    // The adventure's chapter and its scenes copy into the new world,
    // showing on its Story tab in story order, each scene upcoming --
    // the copy never keeps a story state from the adventure (#819,
    // #851).
    expect(worldId).toBeTruthy();
    await signInAs(page, config, secondGm, `/worlds/${worldId}`);
    await expect(page.getByRole("tab", { name: "World Details" })).toBeVisible();
    const storyTab = page.getByRole("tab", { name: "Story", exact: true });
    await expect(storyTab).toBeVisible();
    await storyTab.click();
    const chapterPanel = page.getByRole("region", {
      name: `Chapter 1: ${chapterTitle}`,
    });
    await expect(chapterPanel).toBeVisible({ timeout: 30000 });
    await expect(
      chapterPanel.getByRole("heading", { name: chapterTitle, exact: true })
    ).toBeVisible();
    await expect
      .poll(
        async () =>
          chapterPanel.getByRole("heading", { level: 4 }).allTextContents(),
        { timeout: 30000 }
      )
      .toEqual([firstSceneTitle, secondSceneTitle]);
    // Every copied scene is still to come.
    await expect(
      chapterPanel.getByText("Upcoming", { exact: true })
    ).toHaveCount(2);

    // Putting one in play shows the copied scene's own text: its
    // chapter, what is at stake and how it opens.
    await chapterPanel
      .getByRole("button", { name: `Put ${firstSceneTitle} in play` })
      .click();
    const inPlay = page.getByRole("region", { name: "In play" });
    await expect(
      inPlay.getByRole("heading", { name: firstSceneTitle, exact: true })
    ).toBeVisible({ timeout: 30000 });
    await expect(inPlay.getByText(chapterTitle)).toBeVisible();
    await expect(inPlay.getByText(sceneStakes)).toBeVisible();
    await expect(inPlay.getByText(sceneOpening)).toBeVisible();
  });

  test("a hand-added NPC left hidden copies into the new campaign hidden: its GM finds it, a player does not", async ({
    page,
  }) => {
    // The creator adds an NPC by hand, leaving "Revealed when a
    // campaign starts" off (#743).
    await signInAs(
      page,
      config,
      creator,
      `/adventures/${hiddenPlaysetId}?section=npcs`
    );
    await expect(
      page.getByRole("heading", { name: hiddenPlaysetName, exact: true })
    ).toBeVisible();
    await page.getByRole("button", { name: "Add person" }).click();
    const form = page.getByRole("dialog");
    await expect(form).toBeVisible();
    await form.getByLabel("Name", { exact: true }).fill(hiddenNpcName);
    const playersSwitch = form.getByRole("checkbox", {
      name: "Revealed when a campaign starts",
    });
    await expect(playersSwitch).not.toBeChecked();
    await form.getByRole("button", { name: "Save", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: hiddenNpcName })
    ).toBeVisible();
    await expect(page.getByText("Hidden from players")).toBeVisible();

    // The creator starts a campaign from the adventure through
    // Start campaign and the steps (#746).
    hiddenCampaignId = await startCampaignFromPlaysetThroughSteps(page, {
      campaignName: hiddenCampaignName,
      playsetName: hiddenPlaysetName,
    });

    // As the campaign's GM, the hidden NPC is in its world.
    const sections = page.getByRole("tablist", {
      name: "Campaign sections",
    });
    await expect(
      sections.getByRole("tab", { name: "NPCs", exact: true })
    ).toBeVisible();
    await sections.getByRole("tab", { name: "NPCs", exact: true }).click();
    await expect(page.getByText(hiddenNpcName)).toBeVisible();
    await expect(page.getByText(sharedNpcName)).toBeVisible();

    // A player in the campaign sees the shared NPC — proof the
    // list loaded — but not the hidden one.
    await joinCampaignAs(player, hiddenCampaignId);
    await signInAs(page, config, player, campaignUrl(hiddenCampaignId));
    await expect(page.getByRole("tab", { name: "Chat" })).toBeVisible();
    const playerSections = page.getByRole("tablist", {
      name: "Campaign sections",
    });
    await playerSections
      .getByRole("tab", { name: "NPCs", exact: true })
      .click();
    await expect(page.getByText(sharedNpcName)).toBeVisible();
    await expect(page.getByText(hiddenNpcName)).toHaveCount(0);
  });
});
