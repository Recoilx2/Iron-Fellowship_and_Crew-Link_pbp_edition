import { afterEach, describe, expect, it } from "vitest";

import { CampaignType } from "api-calls/campaign/_campaign.type";
import { createPlaysetLocation } from "api-calls/playsets/createPlaysetLocation";
import { createPlaysetNPC } from "api-calls/playsets/createPlaysetNPC";
import { getPlaysetRow } from "api-calls/playsets/getPlaysetRow";
import { listPlaysets } from "api-calls/playsets/listPlaysets";
import { startFromPlayset } from "api-calls/playsets/startFromPlayset";
import { updatePlayset } from "api-calls/playsets/updatePlayset";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  insertPlaysetAs,
  readAsAdmin,
  shareAdventure,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

// Seam under test: adventures are private to their creator unless
// shared with the other GMs on the server (#828, spec #708). A new
// adventure is in its creator's list and in no one else's, and no one
// else can start a campaign from it; once the creator shares it, every
// signed-in user lists it and may start from it; and a campaign started
// from a shared adventure keeps its world and its copied items after
// the adventure is made private again.
describe.skipIf(!config)("a private adventure", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];
  let campaignIds: string[] = [];
  let worldIds: string[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
  };

  const trackStart = <T extends { campaignId: string; worldId: string }>(
    result: T
  ) => {
    campaignIds.push(result.campaignId);
    worldIds.push(result.worldId);
    return result;
  };

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    if (worldIds.length > 0) {
      await adminClient(cfg).from("worlds").delete().in("id", worldIds);
      worldIds = [];
    }
    if (campaignIds.length > 0) {
      await adminClient(cfg)
        .from("campaigns")
        .delete()
        .in("id", campaignIds);
      campaignIds = [];
    }
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  // One place and one NPC in the adventure, written as its creator
  // through the same calls the adventure page uses, so a campaign
  // started from it has items to keep.
  const seedItems = async (playsetId: string) => {
    await createPlaysetLocation({
      playsetId,
      name: "Private Harbour",
      sharedWithPlayers: true,
    });
    await createPlaysetNPC({
      playsetId,
      name: "Harbour Keeper",
      sharedWithPlayers: true,
    });
  };

  it("hides a new adventure from every other signed-in user and refuses their start until its creator shares it", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const secondGm = track(await createPerson(cfg, "second-gm"));
    const player = track(await createPerson(cfg, "player"));

    const playsetId = await insertPlaysetAs(
      creator,
      "The Drowned Coast",
      playsetIds
    );
    await signSingletonInAs(creator);
    await seedItems(playsetId);

    // The creator lists their own new adventure.
    const ownList = await listPlaysets();
    expect(ownList.map((row) => row.id)).toContain(playsetId);

    // Neither another GM nor a player lists it, reads it, or starts
    // a campaign from it: the row rules and the start function refuse
    // both the same way.
    for (const outsider of [secondGm, player]) {
      await signSingletonInAs(outsider);
      const listed = await listPlaysets();
      expect(listed.map((row) => row.id)).not.toContain(playsetId);

      await expect(
        getPlaysetRow({ playsetId })
      ).resolves.toBeUndefined();

      const campaignName = `Refused Start ${outsider.email}`;
      await expect(
        startFromPlayset({
          playsetId,
          campaignName,
          campaignType: CampaignType.Guided,
        })
      ).rejects.toMatchObject({ code: "42501" });
      // The refusal came before any campaign existed.
      const { data: strayCampaigns, error: strayError } = await adminClient(cfg)
        .from("campaigns")
        .select("id")
        .eq("name", campaignName);
      expect(strayError).toBeNull();
      expect(strayCampaigns).toEqual([]);
    }

    // The creator shares it through the same update the adventure
    // page's switch makes, and the returned row reads it back.
    await signSingletonInAs(creator);
    const shared = await updatePlayset({ playsetId, shared: true });
    expect(shared.shared).toBe(true);

    // Now every signed-in user lists it, reads it, and the other GM
    // starts a campaign from it.
    await signSingletonInAs(secondGm);
    expect((await listPlaysets()).map((row) => row.id)).toContain(playsetId);
    await expect(getPlaysetRow({ playsetId })).resolves.toMatchObject({
      id: playsetId,
      shared: true,
    });
    const started = trackStart(
      await startFromPlayset({
        playsetId,
        campaignName: "Second GM Campaign",
        campaignType: CampaignType.Guided,
      })
    );
    const worlds = await readAsAdmin(cfg, "worlds", "id", started.worldId);
    expect(worlds[0].playset_id).toBe(playsetId);

    await signSingletonInAs(player);
    expect((await listPlaysets()).map((row) => row.id)).toContain(playsetId);
  });

  it("keeps a campaign another GM started from a shared adventure once its creator makes the adventure private again", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const secondGm = track(await createPerson(cfg, "second-gm"));

    const playsetId = await insertPlaysetAs(
      creator,
      "The Salt Ledger",
      playsetIds
    );
    await signSingletonInAs(creator);
    await seedItems(playsetId);
    await shareAdventure(cfg, playsetId);

    // The other GM starts from the shared adventure, which copies its
    // world and items.
    await signSingletonInAs(secondGm);
    const started = trackStart(
      await startFromPlayset({
        playsetId,
        campaignName: "The Salt Ledger Campaign",
        campaignType: CampaignType.Guided,
      })
    );
    const copiedLocations = await readAsAdmin(
      cfg,
      "world_locations",
      "world_id",
      started.worldId
    );
    const copiedNpcs = await readAsAdmin(
      cfg,
      "world_npcs",
      "world_id",
      started.worldId
    );
    expect(copiedLocations.map((row) => row.name)).toEqual(["Private Harbour"]);
    expect(copiedNpcs.map((row) => row.name)).toEqual(["Harbour Keeper"]);

    // The creator makes the adventure private again: who may start
    // from an adventure is decided when they start, never for a
    // campaign already under way.
    await signSingletonInAs(creator);
    const privateAgain = await updatePlayset({ playsetId, shared: false });
    expect(privateAgain.shared).toBe(false);

    // The other GM's campaign keeps its world and both copied items.
    await signSingletonInAs(secondGm);
    const { data: world, error: worldError } = await secondGm.client
      .from("worlds")
      .select("id,name,playset_id")
      .eq("id", started.worldId)
      .maybeSingle();
    expect(worldError).toBeNull();
    expect(world).toMatchObject({
      id: started.worldId,
      playset_id: playsetId,
    });
    const { data: locations, error: locationsError } = await secondGm.client
      .from("world_locations")
      .select("name")
      .eq("world_id", started.worldId);
    expect(locationsError).toBeNull();
    expect(locations?.map((row) => row.name)).toEqual(["Private Harbour"]);
    const { data: npcs, error: npcsError } = await secondGm.client
      .from("world_npcs")
      .select("name")
      .eq("world_id", started.worldId);
    expect(npcsError).toBeNull();
    expect(npcs?.map((row) => row.name)).toEqual(["Harbour Keeper"]);

    // The campaign is still theirs, and the adventure has left their
    // list.
    const { data: campaign } = await secondGm.client
      .from("campaigns")
      .select("id")
      .eq("id", started.campaignId)
      .maybeSingle();
    expect(campaign?.id).toBe(started.campaignId);
    expect((await listPlaysets()).map((row) => row.id)).not.toContain(
      playsetId
    );
  });
});
