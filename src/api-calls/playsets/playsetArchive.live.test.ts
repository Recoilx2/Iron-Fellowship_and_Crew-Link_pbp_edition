import { afterEach, describe, expect, it } from "vitest";

import { CampaignType } from "api-calls/campaign/_campaign.type";
import { countPlaysetCampaignWorlds } from "api-calls/playsets/countPlaysetCampaignWorlds";
import { createPlaysetLocation } from "api-calls/playsets/createPlaysetLocation";
import { startFromPlayset } from "api-calls/playsets/startFromPlayset";
import { listPlaysets } from "api-calls/playsets/listPlaysets";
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
  shareAdventure,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

// Seam under test: an adventure a campaign uses can't be deleted,
// and can be archived (#830, spec #708). Deleting an adventure a
// world names is refused at the database and works once no world
// names it; the creator alone counts the worlds using an
// adventure; an archived adventure can't start a campaign until
// its creator unarchives it, while campaigns already started from
// it keep working.
describe.skipIf(!config)("an archived adventure", () => {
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

  it("refuses deleting an adventure a world uses, and allows it once no world names it", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));

    const playsetId = await insertPlaysetAs(
      creator,
      "The Drowned Coast",
      playsetIds
    );
    await signSingletonInAs(creator);
    await createPlaysetLocation({
      playsetId,
      name: "Archive Harbour",
      sharedWithPlayers: true,
    });
    const started = trackStart(
      await startFromPlayset({
        playsetId,
        campaignName: "Archive Campaign",
        campaignType: CampaignType.Guided,
      })
    );

    // The creator's delete is refused at the database: the started
    // world names the adventure, and its link blocks the delete.
    const refused = await creator.client
      .from("playsets")
      .delete()
      .eq("id", playsetId)
      .select("id");
    expect(refused.error?.code).toBe("23503");
    expect(refused.error?.message).toContain("worlds_playset_id_fkey");
    expect(refused.data ?? []).toEqual([]);

    // Once the campaign's world is gone, the same delete works.
    const { error: worldDeleteError } = await adminClient(cfg)
      .from("worlds")
      .delete()
      .eq("id", started.worldId);
    expect(worldDeleteError).toBeNull();
    worldIds = worldIds.filter((id) => id !== started.worldId);

    const deleted = await creator.client
      .from("playsets")
      .delete()
      .eq("id", playsetId)
      .select("id");
    expect(deleted.error).toBeNull();
    expect(deleted.data?.map((row) => row.id)).toEqual([playsetId]);
    playsetIds = playsetIds.filter((id) => id !== playsetId);
  });

  it("still deletes an adventure no world names, cascading to its own rows", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));

    const playsetId = await insertPlaysetAs(
      creator,
      "An Unused Adventure",
      playsetIds
    );
    await signSingletonInAs(creator);
    await createPlaysetLocation({
      playsetId,
      name: "Unused Harbour",
      sharedWithPlayers: true,
    });

    const deleted = await creator.client
      .from("playsets")
      .delete()
      .eq("id", playsetId)
      .select("id");
    expect(deleted.error).toBeNull();
    expect(deleted.data?.map((row) => row.id)).toEqual([playsetId]);
    playsetIds = playsetIds.filter((id) => id !== playsetId);

    const { data: locations, error: locationsError } = await adminClient(cfg)
      .from("playset_locations")
      .select("id")
      .eq("playset_id", playsetId);
    expect(locationsError).toBeNull();
    expect(locations).toEqual([]);
  });

  it("counts the worlds using an adventure for its creator (2) and refuses anyone else", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const secondGm = track(await createPerson(cfg, "second-gm"));

    const playsetId = await insertPlaysetAs(
      creator,
      "The Salt Ledger",
      playsetIds
    );
    await shareAdventure(cfg, playsetId);

    await signSingletonInAs(creator);
    await expect(countPlaysetCampaignWorlds({ playsetId })).resolves.toBe(0);

    trackStart(
      await startFromPlayset({
        playsetId,
        campaignName: "Creator Campaign",
        campaignType: CampaignType.Guided,
      })
    );
    await signSingletonInAs(secondGm);
    trackStart(
      await startFromPlayset({
        playsetId,
        campaignName: "Second GM Campaign",
        campaignType: CampaignType.Guided,
      })
    );

    // The creator reads the count of both campaigns' worlds.
    await signSingletonInAs(creator);
    await expect(countPlaysetCampaignWorlds({ playsetId })).resolves.toBe(2);

    // Anyone else is refused, even a GM whose campaign uses it.
    await signSingletonInAs(secondGm);
    await expect(
      countPlaysetCampaignWorlds({ playsetId })
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("refuses starting a campaign from an archived adventure until its creator unarchives it, and keeps started campaigns working", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));

    const playsetId = await insertPlaysetAs(
      creator,
      "The Harbourmare",
      playsetIds
    );
    await signSingletonInAs(creator);
    await createPlaysetLocation({
      playsetId,
      name: "Archived Harbour",
      sharedWithPlayers: true,
    });

    const started = trackStart(
      await startFromPlayset({
        playsetId,
        campaignName: "Before Archive Campaign",
        campaignType: CampaignType.Guided,
      })
    );

    // The creator archives the adventure through the same update
    // the archive screen makes (#833), and the row reads it back.
    const archivedAt = new Date().toISOString();
    const archived = await updatePlayset({ playsetId, archivedAt });
    expect(archived.archived_at).not.toBeNull();

    // The campaign started from it keeps its world and copied item.
    const { data: world, error: worldError } = await creator.client
      .from("worlds")
      .select("id,name,playset_id")
      .eq("id", started.worldId)
      .maybeSingle();
    expect(worldError).toBeNull();
    expect(world).toMatchObject({
      id: started.worldId,
      playset_id: playsetId,
    });
    const { data: locations, error: locationsError } = await creator.client
      .from("world_locations")
      .select("name")
      .eq("world_id", started.worldId);
    expect(locationsError).toBeNull();
    expect(locations?.map((row) => row.name)).toEqual(["Archived Harbour"]);

    // A new start from the archived adventure is refused, before
    // any campaign exists.
    const refusedName = "Archived Start Campaign";
    await expect(
      startFromPlayset({
        playsetId,
        campaignName: refusedName,
        campaignType: CampaignType.Guided,
      })
    ).rejects.toMatchObject({ code: "23514" });
    const { data: strayCampaigns, error: strayError } = await adminClient(cfg)
      .from("campaigns")
      .select("id")
      .eq("name", refusedName);
    expect(strayError).toBeNull();
    expect(strayCampaigns).toEqual([]);

    // Unarchiving it lets it start again.
    const unarchived = await updatePlayset({ playsetId, archivedAt: null });
    expect(unarchived.archived_at).toBeNull();
    trackStart(
      await startFromPlayset({
        playsetId,
        campaignName: "After Unarchive Campaign",
        campaignType: CampaignType.Guided,
      })
    );
  });

  it("filters archived adventures out of the list query unless asked to include them (#833)", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));

    const playsetId = await insertPlaysetAs(
      creator,
      "The Filtered Ledger",
      playsetIds
    );
    await signSingletonInAs(creator);

    expect((await listPlaysets()).map((row) => row.id)).toContain(playsetId);

    await updatePlayset({
      playsetId,
      archivedAt: new Date().toISOString(),
    });

    // The default read's query excludes the archived adventure; only
    // an explicit includeArchived brings it back.
    expect((await listPlaysets()).map((row) => row.id)).not.toContain(
      playsetId
    );
    expect(
      (await listPlaysets({ includeArchived: true })).map((row) => row.id)
    ).toContain(playsetId);
  });

  it("never lists another GM's archived adventure, private or shared, and still lists their shared live one", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "archive-creator"));
    const otherGm = track(await createPerson(cfg, "archive-other-gm"));

    const privateId = await insertPlaysetAs(
      creator,
      "The Private Ledger",
      playsetIds
    );
    const sharedArchivedId = await insertPlaysetAs(
      creator,
      "The Shared Ledger",
      playsetIds
    );
    const sharedLiveId = await insertPlaysetAs(
      creator,
      "The Open Ledger",
      playsetIds
    );
    await shareAdventure(cfg, sharedArchivedId);
    await shareAdventure(cfg, sharedLiveId);

    await signSingletonInAs(creator);
    for (const playsetId of [privateId, sharedArchivedId]) {
      await updatePlayset({
        playsetId,
        archivedAt: new Date().toISOString(),
      });
    }

    // Another GM's list: the shared adventure still in use is there (so
    // the list itself works), the archived ones are not, and the private
    // one stays out even when archived rows are asked for.
    await signSingletonInAs(otherGm);
    const listed = (await listPlaysets()).map((row) => row.id);
    expect(listed).toContain(sharedLiveId);
    expect(listed).not.toContain(privateId);
    expect(listed).not.toContain(sharedArchivedId);
    const withArchived = (await listPlaysets({ includeArchived: true })).map(
      (row) => row.id
    );
    expect(withArchived).not.toContain(privateId);
  });
});
