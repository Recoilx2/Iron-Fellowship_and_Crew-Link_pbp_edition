import { afterEach, describe, expect, it } from "vitest";

import { CampaignType } from "api-calls/campaign/_campaign.type";
import { startFromPlayset } from "api-calls/playsets/startFromPlayset";
import {
  adminClient,
  createPerson,
  deletePerson,
  grantMembership,
  liveStackConfig,
  randomCampaignId,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  insertPlaysetAs,
  readAsAdmin,
  sha256CopyId,
  sha256Hex,
  shareAdventure,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

interface ThreatInsert {
  playset_id: string;
  name: string;
  rank?: string;
  menace_ticks?: number;
}

/** A picture record inside one playset's folder, named by its digest. */
async function insertPictureAs(
  person: LivePerson,
  playsetId: string,
  label: string
): Promise<string> {
  const digest = sha256Hex(label);
  const { data, error } = await person.client
    .from("playset_pictures")
    .insert({
      playset_id: playsetId,
      storage_name: `playsets/${playsetId}/${digest}.png`,
      preview_name: `playsets/${playsetId}/${digest}-preview.jpg`,
      digest,
      original_file_name: "choir.png",
      package_path: "pictures/choir.png",
      mime_type: "image/png",
      size_bytes: 1234,
      width: 640,
      height: 480,
      caption: "The drowned choir",
      tags: ["choir"],
      kind: "lore",
    })
    .select("id")
    .single();
  expect(error).toBeNull();
  if (!data) throw new Error("picture insert returned no row");
  return (data as { id: string }).id;
}

// Seam under test: threats with a menace track (#817) through the data
// API as signed-in people -- the creator writing adventure threats and
// their GM details (dangerous with an empty track by default, menace
// fenced to 0..40, a stranger reading and writing nothing), the copy
// into a new campaign world at start (deterministic threat ids,
// menace and rank kept, status active, pictures remapped in order
// with foreign ones dropped, GM details carried), and the world rules
// (GMs read and write every threat and its details, players read only
// revealed threats -- never GM details, never a hidden threat).
// They skip without a stack, like every other live test.
describe.skipIf(!config)("threats end to end", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];
  let campaignIds: string[] = [];
  let worldIds: string[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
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

  it("defaults a threat to dangerous with an empty track, hidden, and refuses menace outside 0 to 40 and strangers", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const stranger = track(await createPerson(cfg, "stranger"));
    const playsetId = await insertPlaysetAs(creator, "Threats Playset", playsetIds);

    // No rank, menace or hidden flag sent: dangerous, 0 ticks, hidden.
    const inserted = await creator.client
      .from("playset_threats")
      .insert({ playset_id: playsetId, name: "The Drowned Choir" })
      .select("id, rank, menace_ticks, shared_with_players, picture_ids, sort_order")
      .single();
    expect(inserted.error).toBeNull();
    expect(inserted.data).toMatchObject({
      rank: "dangerous",
      menace_ticks: 0,
      shared_with_players: false,
      picture_ids: [],
      sort_order: 0,
    });
    const threatId = (inserted.data as { id: string }).id;

    // The creator's GM details sit one row per threat.
    const details = await creator.client
      .from("playset_threat_gm_details")
      .insert({
        threat_id: threatId,
        goal: "Drown the harbour bell",
        when_full: "The bell tolls and the drowned rise",
        notes: "Marks menace when the tide turns",
      })
      .select("threat_id, goal, when_full, notes")
      .single();
    expect(details.error).toBeNull();
    expect(details.data).toMatchObject({
      threat_id: threatId,
      goal: "Drown the harbour bell",
    });

    // Menace outside 0..40 (and an unknown rank) is refused.
    const refusedRows: ThreatInsert[] = [
      { playset_id: playsetId, name: "Too full", menace_ticks: 41 },
      { playset_id: playsetId, name: "Too empty", menace_ticks: -1 },
      { playset_id: playsetId, name: "Unknown rank", rank: "cosmic" },
    ];
    for (const row of refusedRows) {
      const refused = await creator.client
        .from("playset_threats")
        .insert(row)
        .select("id");
      expect(refused.error).not.toBeNull();
      expect(refused.data ?? []).toEqual([]);
    }

    // A stranger writes nothing into the creator's adventure and
    // reads neither the threats nor their GM details.
    const strangerInsert = await stranger.client
      .from("playset_threats")
      .insert({ playset_id: playsetId, name: "Stranger's threat" })
      .select("id");
    expect(strangerInsert.error).not.toBeNull();
    const strangerReads = await stranger.client
      .from("playset_threats")
      .select("id")
      .eq("playset_id", playsetId);
    expect(strangerReads.error).toBeNull();
    expect(strangerReads.data ?? []).toEqual([]);
    const strangerDetails = await stranger.client
      .from("playset_threat_gm_details")
      .select("threat_id")
      .eq("threat_id", threatId);
    expect(strangerDetails.error).toBeNull();
    expect(strangerDetails.data ?? []).toEqual([]);

    // A stranger's update and delete match no rows on either
    // adventure table, and the creator's rows are unchanged.
    const strangerUpdate = await stranger.client
      .from("playset_threats")
      .update({ name: "Renamed by a stranger" })
      .eq("id", threatId)
      .select("id");
    expect(strangerUpdate.error).toBeNull();
    expect(strangerUpdate.data ?? []).toEqual([]);
    const strangerDelete = await stranger.client
      .from("playset_threats")
      .delete()
      .eq("id", threatId)
      .select("id");
    expect(strangerDelete.error).toBeNull();
    expect(strangerDelete.data ?? []).toEqual([]);
    const strangerDetailsUpdate = await stranger.client
      .from("playset_threat_gm_details")
      .update({ goal: "Stranger goal" })
      .eq("threat_id", threatId)
      .select("threat_id");
    expect(strangerDetailsUpdate.error).toBeNull();
    expect(strangerDetailsUpdate.data ?? []).toEqual([]);
    const strangerDetailsDelete = await stranger.client
      .from("playset_threat_gm_details")
      .delete()
      .eq("threat_id", threatId)
      .select("threat_id");
    expect(strangerDetailsDelete.error).toBeNull();
    expect(strangerDetailsDelete.data ?? []).toEqual([]);
    const stillThere = await creator.client
      .from("playset_threats")
      .select("name")
      .eq("id", threatId)
      .single();
    expect(stillThere.error).toBeNull();
    expect(stillThere.data).toEqual({ name: "The Drowned Choir" });
  });

  it("copies threats and GM details at start with deterministic ids, menace kept, status active and pictures remapped, then holds the world rules", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const stranger = track(await createPerson(cfg, "stranger"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const player = track(await createPerson(cfg, "player"));
    const playsetId = await insertPlaysetAs(creator, "Copy Threats Playset", playsetIds);
    const otherPlaysetId = await insertPlaysetAs(stranger, "Other Playset", playsetIds);
    // The starting GM did not create the adventure, so the creator
    // shares it with the other GMs first (#828).
    await shareAdventure(cfg, playsetId);

    const pictureId = await insertPictureAs(creator, playsetId, "choir-picture");
    const foreignPictureId = await insertPictureAs(
      stranger,
      otherPlaysetId,
      "foreign-picture"
    );
    const namelessPictureId = randomCampaignId();

    const insertThreatAs = async (
      row: Record<string, unknown>
    ): Promise<string> => {
      const { data, error } = await creator.client
        .from("playset_threats")
        .insert(row)
        .select("id")
        .single();
      expect(error).toBeNull();
      if (!data) throw new Error("threat insert returned no row");
      return (data as { id: string }).id;
    };
    const insertDetailsAs = async (threatId: string) => {
      const { error } = await creator.client
        .from("playset_threat_gm_details")
        .insert({
          threat_id: threatId,
          goal: "Drown the harbour bell",
          when_full: "The bell tolls and the drowned rise",
          notes: "Marks menace when the tide turns",
        });
      expect(error).toBeNull();
    };

    const revealedId = await insertThreatAs({
      playset_id: playsetId,
      name: "The Drowned Choir",
      rank: "formidable",
      menace_ticks: 13,
      description: "A choir in the flooded chapel",
      picture_ids: [pictureId, foreignPictureId, namelessPictureId],
      shared_with_players: true,
      sort_order: 2,
    });
    await insertDetailsAs(revealedId);
    const hiddenId = await insertThreatAs({
      playset_id: playsetId,
      name: "The Pale Auditor",
    });
    await insertDetailsAs(hiddenId);

    await signSingletonInAs(gm);
    const started = await startFromPlayset({
      playsetId,
      campaignName: "Threats Campaign",
      campaignType: CampaignType.Guided,
      rulesetId: "classic",
    });
    campaignIds.push(started.campaignId);
    worldIds.push(started.worldId);
    await grantMembership(cfg, started.campaignId, player.userId, "player");

    // Both threats copied under deterministic threat ids: menace and
    // rank kept, status active, the adventure's own picture remapped
    // to its copy and the foreign and nameless ones dropped.
    const copies = await readAsAdmin(cfg, "world_threats", "world_id", started.worldId);
    expect(copies).toHaveLength(2);
    const revealedCopyId = sha256CopyId(started.worldId, "threat", revealedId);
    const hiddenCopyId = sha256CopyId(started.worldId, "threat", hiddenId);
    const byId = new Map(copies.map((row) => [row.id as string, row]));
    expect(byId.get(revealedCopyId)).toMatchObject({
      name: "The Drowned Choir",
      rank: "formidable",
      menace_ticks: 13,
      description: "A choir in the flooded chapel",
      picture_ids: [sha256CopyId(started.worldId, "picture", pictureId)],
      shared_with_players: true,
      sort_order: 2,
      status: "active",
    });
    expect(byId.get(hiddenCopyId)).toMatchObject({
      name: "The Pale Auditor",
      rank: "dangerous",
      menace_ticks: 0,
      shared_with_players: false,
      status: "active",
    });

    // The GM details copy across under the copied threat id.
    const copiedDetails = await readAsAdmin(
      cfg,
      "world_threat_gm_details",
      "threat_id",
      revealedCopyId
    );
    expect(copiedDetails).toHaveLength(1);
    expect(copiedDetails[0]).toMatchObject({
      goal: "Drown the harbour bell",
      when_full: "The bell tolls and the drowned rise",
      notes: "Marks menace when the tide turns",
    });

    // The player reads the revealed threat's public face only --
    // never the hidden threat, never any GM details.
    const playerReads = await player.client
      .from("world_threats")
      .select("id, name, description, rank, menace_ticks")
      .eq("world_id", started.worldId);
    expect(playerReads.error).toBeNull();
    expect(playerReads.data).toEqual([
      {
        id: revealedCopyId,
        name: "The Drowned Choir",
        description: "A choir in the flooded chapel",
        rank: "formidable",
        menace_ticks: 13,
      },
    ]);
    for (const threatCopyId of [revealedCopyId, hiddenCopyId]) {
      const playerDetails = await player.client
        .from("world_threat_gm_details")
        .select("threat_id, goal, when_full, notes")
        .eq("threat_id", threatCopyId);
      expect(playerDetails.error).toBeNull();
      expect(playerDetails.data ?? []).toEqual([]);
    }

    // The GM reads every threat and every GM-details row.
    const gmReads = await gm.client
      .from("world_threats")
      .select("id")
      .eq("world_id", started.worldId)
      .order("id", { ascending: true });
    expect(gmReads.error).toBeNull();
    expect(
      ((gmReads.data ?? []) as Array<{ id: string }>).map((row) => row.id)
    ).toEqual([revealedCopyId, hiddenCopyId].sort());
    const gmDetails = await gm.client
      .from("world_threat_gm_details")
      .select("threat_id, goal")
      .eq("threat_id", hiddenCopyId);
    expect(gmDetails.error).toBeNull();
    expect(gmDetails.data).toEqual([
      { threat_id: hiddenCopyId, goal: "Drown the harbour bell" },
    ]);

    // Only GMs write world threats and their details: the player's
    // insert is refused and its update and delete match no rows,
    // leaving the copied rows unchanged.
    const playerInsert = await player.client
      .from("world_threats")
      .insert({ world_id: started.worldId, name: "Player-made threat" })
      .select("id");
    expect(playerInsert.error).not.toBeNull();
    expect(playerInsert.data ?? []).toEqual([]);
    const playerDetailsInsert = await player.client
      .from("world_threat_gm_details")
      .insert({ threat_id: revealedCopyId, goal: "Player goal" })
      .select("threat_id");
    expect(playerDetailsInsert.error).not.toBeNull();
    const playerUpdate = await player.client
      .from("world_threats")
      .update({ name: "Renamed by hand" })
      .eq("id", revealedCopyId)
      .select("id");
    expect(playerUpdate.error).toBeNull();
    expect(playerUpdate.data ?? []).toEqual([]);
    const playerDelete = await player.client
      .from("world_threats")
      .delete()
      .eq("id", revealedCopyId)
      .select("id");
    expect(playerDelete.error).toBeNull();
    expect(playerDelete.data ?? []).toEqual([]);
    const playerDetailsUpdate = await player.client
      .from("world_threat_gm_details")
      .update({ goal: "Player goal" })
      .eq("threat_id", revealedCopyId)
      .select("threat_id");
    expect(playerDetailsUpdate.error).toBeNull();
    expect(playerDetailsUpdate.data ?? []).toEqual([]);
    const playerDetailsDelete = await player.client
      .from("world_threat_gm_details")
      .delete()
      .eq("threat_id", revealedCopyId)
      .select("threat_id");
    expect(playerDetailsDelete.error).toBeNull();
    expect(playerDetailsDelete.data ?? []).toEqual([]);
    const unchanged = await readAsAdmin(cfg, "world_threats", "world_id", started.worldId);
    expect(unchanged).toHaveLength(2);
    expect(unchanged.find((row) => row.id === revealedCopyId)?.name).toBe(
      "The Drowned Choir"
    );

    // A GM writes a world threat directly, with the same defaults,
    // and its GM details; menace outside the fence is refused there
    // too.
    const gmMade = await gm.client
      .from("world_threats")
      .insert({ world_id: started.worldId, name: "The Ember Court" })
      .select("id, rank, menace_ticks, shared_with_players, status")
      .single();
    expect(gmMade.error).toBeNull();
    expect(gmMade.data).toMatchObject({
      rank: "dangerous",
      menace_ticks: 0,
      shared_with_players: false,
      status: "active",
    });
    const gmMadeId = (gmMade.data as { id: string }).id;
    const gmMadeDetails = await gm.client
      .from("world_threat_gm_details")
      .insert({ threat_id: gmMadeId, goal: "Burn the treaty oak" })
      .select("threat_id, goal")
      .single();
    expect(gmMadeDetails.error).toBeNull();
    expect(gmMadeDetails.data).toMatchObject({
      threat_id: gmMadeId,
      goal: "Burn the treaty oak",
    });
    const gmOverfull = await gm.client
      .from("world_threats")
      .insert({ world_id: started.worldId, name: "Overfull", menace_ticks: 41 })
      .select("id");
    expect(gmOverfull.error).not.toBeNull();
    expect(gmOverfull.data ?? []).toEqual([]);
  });
});
