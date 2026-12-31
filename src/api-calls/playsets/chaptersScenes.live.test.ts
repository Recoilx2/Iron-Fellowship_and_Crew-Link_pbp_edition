import { describe, expect, it, afterEach } from "vitest";

import { CampaignType } from "api-calls/campaign/_campaign.type";
import { startFromPlayset } from "api-calls/playsets/startFromPlayset";
import {
  adminClient,
  createPerson,
  deletePerson,
  grantMembership,
  liveStackConfig,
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

const STRAY_ID = "00000000-0000-4000-8000-0000000000aa";

/** Inserts one row as the person; a refusal fails the test. */
async function insertRowAs(
  person: LivePerson,
  table: string,
  row: Record<string, unknown>
): Promise<string> {
  const { data, error } = await person.client
    .from(table)
    .insert(row)
    .select("id")
    .single();
  expect(error).toBeNull();
  if (!data) throw new Error(`${table} insert returned no row`);
  return (data as { id: string }).id;
}

/** A picture library record inside one playset's folder, named by its digest. */
async function insertPictureAs(
  person: LivePerson,
  playsetId: string,
  label: string
): Promise<string> {
  const digest = sha256Hex(label);
  return insertRowAs(person, "playset_pictures", {
    playset_id: playsetId,
    storage_name: `playsets/${playsetId}/${digest}.png`,
    preview_name: `playsets/${playsetId}/${digest}-preview.jpg`,
    digest,
    original_file_name: "harbour.png",
    package_path: "pictures/harbour.png",
    mime_type: "image/png",
    size_bytes: 12345,
    width: 800,
    height: 600,
    caption: "Saltmere harbour",
    tags: ["harbour"],
    kind: "scene",
  });
}

// Seam under test: chapters and scenes (#819) through the data API
// as signed-in people -- the adventure creator writing chapters and
// their scenes (a stranger reading and writing nothing, a deleted
// chapter taking its scenes with it), the copy into a new campaign
// world at start (deterministic chapter and scene ids, every link
// remapped to its copy with strays dropped, the passage copied as
// is, every scene upcoming with no outcome), and the world rules
// (GMs read and write chapters and scenes, players read none, two
// scenes in play at once, unknown status and outcome refused).
// They skip without a stack, like every other live test.
describe.skipIf(!config)("chapters and scenes end to end", () => {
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

  it("lets the creator write chapters and scenes, a stranger nothing, and deleting a chapter deletes its scenes", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const stranger = track(await createPerson(cfg, "stranger"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Chapters Playset",
      playsetIds
    );

    const chapterId = await insertRowAs(creator, "playset_chapters", {
      playset_id: playsetId,
      title: "Arrival",
      summary: "The party reaches Saltmere.",
      sort_order: 10,
    });
    const sceneId = await insertRowAs(creator, "playset_scenes", {
      playset_id: playsetId,
      chapter_id: chapterId,
      sort_order: 10,
      title: "The harbour at dusk",
      opening: "The ferry grinds against a jetty that should be dry.",
      stakes: "Whether the town trusts the newcomers.",
      intent: "The party meets Brother Anselm and hears the bell.",
      win_outcome: "Anselm takes them to the abbey that night.",
      lose_outcome: "The town shuts its doors; the choir marks menace.",
      skip_outcome: "The party goes straight to the abbey.",
      notes: "Ring the bell only once the tide is out.",
      passage_book: "main",
      passage_section: "the-harbour-at-dusk",
    });

    const read = await creator.client
      .from("playset_scenes")
      .select(
        "id, chapter_id, title, opening, stakes, intent, win_outcome, lose_outcome, skip_outcome, notes, npc_ids, place_ids, handout_ids, threat_ids, picture_ids, passage_book, passage_section"
      )
      .eq("id", sceneId)
      .single();
    expect(read.error).toBeNull();
    expect(read.data).toEqual({
      id: sceneId,
      chapter_id: chapterId,
      title: "The harbour at dusk",
      opening: "The ferry grinds against a jetty that should be dry.",
      stakes: "Whether the town trusts the newcomers.",
      intent: "The party meets Brother Anselm and hears the bell.",
      win_outcome: "Anselm takes them to the abbey that night.",
      lose_outcome: "The town shuts its doors; the choir marks menace.",
      skip_outcome: "The party goes straight to the abbey.",
      notes: "Ring the bell only once the tide is out.",
      npc_ids: [],
      place_ids: [],
      handout_ids: [],
      threat_ids: [],
      picture_ids: [],
      passage_book: "main",
      passage_section: "the-harbour-at-dusk",
    });

    // A stranger reads no chapters or scenes and writes nothing:
    // inserts are refused by the creator-only rules, and update and
    // delete match no rows.
    for (const table of ["playset_chapters", "playset_scenes"]) {
      const strangerReads = await stranger.client
        .from(table)
        .select("id")
        .eq("playset_id", playsetId);
      expect(strangerReads.error).toBeNull();
      expect(strangerReads.data ?? []).toEqual([]);
    }
    const strangerChapter = await stranger.client
      .from("playset_chapters")
      .insert({ playset_id: playsetId, title: "Stranger chapter" })
      .select("id");
    expect(strangerChapter.error).not.toBeNull();
    expect(strangerChapter.data ?? []).toEqual([]);
    const strangerScene = await stranger.client
      .from("playset_scenes")
      .insert({
        playset_id: playsetId,
        chapter_id: chapterId,
        title: "Stranger scene",
      })
      .select("id");
    expect(strangerScene.error).not.toBeNull();
    expect(strangerScene.data ?? []).toEqual([]);
    const strangerUpdate = await stranger.client
      .from("playset_scenes")
      .update({ title: "Renamed by a stranger" })
      .eq("id", sceneId)
      .select("id");
    expect(strangerUpdate.error).toBeNull();
    expect(strangerUpdate.data ?? []).toEqual([]);
    const strangerDelete = await stranger.client
      .from("playset_chapters")
      .delete()
      .eq("id", chapterId)
      .select("id");
    expect(strangerDelete.error).toBeNull();
    expect(strangerDelete.data ?? []).toEqual([]);

    // Deleting a chapter deletes its scenes: a second chapter and
    // its scene go together, the first chapter's scene stays.
    const doomedChapterId = await insertRowAs(creator, "playset_chapters", {
      playset_id: playsetId,
      title: "Doomed chapter",
      sort_order: 20,
    });
    const doomedSceneId = await insertRowAs(creator, "playset_scenes", {
      playset_id: playsetId,
      chapter_id: doomedChapterId,
      title: "Doomed scene",
    });
    const deleted = await creator.client
      .from("playset_chapters")
      .delete()
      .eq("id", doomedChapterId)
      .select("id");
    expect(deleted.error).toBeNull();
    expect(deleted.data).toEqual([{ id: doomedChapterId }]);
    const doomedGone = await creator.client
      .from("playset_scenes")
      .select("id")
      .eq("id", doomedSceneId);
    expect(doomedGone.data ?? []).toEqual([]);
    const survivor = await creator.client
      .from("playset_scenes")
      .select("id")
      .eq("id", sceneId);
    expect(survivor.data ?? []).toHaveLength(1);
  });

  it("copies chapters and scenes at start with remapped links and strays dropped, every scene upcoming, GMs only in the world, two scenes in play at once, and a deleted world chapter taking its scenes", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const player = track(await createPerson(cfg, "player"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Copy Chapters Playset",
      playsetIds
    );
    const otherPlaysetId = await insertPlaysetAs(
      creator,
      "Elsewhere Playset",
      playsetIds
    );
    // The starting GM did not create the adventure, so the creator
    // shares it with the other GMs first (#828).
    await shareAdventure(cfg, playsetId);

    const npc1 = await insertRowAs(creator, "playset_npcs", {
      playset_id: playsetId,
      name: "Brother Anselm",
    });
    const npc2 = await insertRowAs(creator, "playset_npcs", {
      playset_id: playsetId,
      name: "Widow Cott",
    });
    const foreignNpc = await insertRowAs(creator, "playset_npcs", {
      playset_id: otherPlaysetId,
      name: "Someone Elsewhere",
    });
    const placeId = await insertRowAs(creator, "playset_locations", {
      playset_id: playsetId,
      name: "Saltmere Harbour",
    });
    const handoutId = await insertRowAs(creator, "playset_handouts", {
      playset_id: playsetId,
      title: "A letter from the abbot",
      text: "Do not ring the bell.",
    });
    const threatId = await insertRowAs(creator, "playset_threats", {
      playset_id: playsetId,
      name: "The Drowned Choir",
    });
    const pictureId = await insertPictureAs(creator, playsetId, "harbour-pic");
    const foreignPictureId = await insertPictureAs(
      creator,
      otherPlaysetId,
      "foreign-harbour-pic"
    );
    const foreignPlaceId = await insertRowAs(creator, "playset_locations", {
      playset_id: otherPlaysetId,
      name: "Elsewhere Harbour",
    });
    const foreignHandoutId = await insertRowAs(creator, "playset_handouts", {
      playset_id: otherPlaysetId,
      title: "Another adventure's letter",
      text: "Not Saltmere's business.",
    });
    const foreignThreatId = await insertRowAs(creator, "playset_threats", {
      playset_id: otherPlaysetId,
      name: "An Elsewhere Menace",
    });

    const chapterId = await insertRowAs(creator, "playset_chapters", {
      playset_id: playsetId,
      title: "Arrival",
      summary: "The party reaches Saltmere.",
      sort_order: 10,
    });
    const sceneId = await insertRowAs(creator, "playset_scenes", {
      playset_id: playsetId,
      chapter_id: chapterId,
      sort_order: 10,
      title: "The harbour at dusk",
      opening: "The ferry grinds against a jetty that should be dry.",
      stakes: "Whether the town trusts the newcomers.",
      intent: "The party meets Brother Anselm and hears the bell.",
      win_outcome: "Anselm takes them to the abbey that night.",
      lose_outcome: "The town shuts its doors; the choir marks menace.",
      skip_outcome: "The party goes straight to the abbey.",
      notes: "Ring the bell only once the tide is out.",
      npc_ids: [npc1, npc2, foreignNpc, STRAY_ID],
      place_ids: [placeId, foreignPlaceId],
      handout_ids: [handoutId, foreignHandoutId],
      threat_ids: [threatId, foreignThreatId],
      picture_ids: [pictureId, foreignPictureId],
      passage_book: "main",
      passage_section: "the-harbour-at-dusk",
    });
    const secondSceneId = await insertRowAs(creator, "playset_scenes", {
      playset_id: playsetId,
      chapter_id: chapterId,
      sort_order: 20,
      title: "The bell tower",
    });

    await signSingletonInAs(gm);
    const started = await startFromPlayset({
      playsetId,
      campaignName: "Chapters Campaign",
      campaignType: CampaignType.Guided,
      rulesetId: "classic",
    });
    campaignIds.push(started.campaignId);
    worldIds.push(started.worldId);
    await grantMembership(cfg, started.campaignId, player.userId, "player");

    const chapterCopyId = sha256CopyId(started.worldId, "chapter", chapterId);
    const sceneCopyId = sha256CopyId(started.worldId, "scene", sceneId);
    const secondSceneCopyId = sha256CopyId(
      started.worldId,
      "scene",
      secondSceneId
    );

    const worldChapters = await readAsAdmin(
      cfg,
      "world_chapters",
      "world_id",
      started.worldId
    );
    expect(worldChapters).toEqual([
      expect.objectContaining({
        id: chapterCopyId,
        world_id: started.worldId,
        title: "Arrival",
        summary: "The party reaches Saltmere.",
        sort_order: 10,
      }),
    ]);

    const worldScenes = await readAsAdmin(
      cfg,
      "world_scenes",
      "world_id",
      started.worldId
    );
    const sceneById = new Map(worldScenes.map((row) => [row.id, row]));
    const copied = sceneById.get(sceneCopyId);
    expect(copied).toBeDefined();
    expect(copied).toMatchObject({
      world_id: started.worldId,
      chapter_id: chapterCopyId,
      sort_order: 10,
      title: "The harbour at dusk",
      opening: "The ferry grinds against a jetty that should be dry.",
      stakes: "Whether the town trusts the newcomers.",
      intent: "The party meets Brother Anselm and hears the bell.",
      win_outcome: "Anselm takes them to the abbey that night.",
      lose_outcome: "The town shuts its doors; the choir marks menace.",
      skip_outcome: "The party goes straight to the abbey.",
      notes: "Ring the bell only once the tide is out.",
      // Links remapped to their copies in order; every foreign link
      // and the stray id drop out.
      npc_ids: [
        sha256CopyId(started.worldId, "npc", npc1),
        sha256CopyId(started.worldId, "npc", npc2),
      ],
      place_ids: [sha256CopyId(started.worldId, "location", placeId)],
      handout_ids: [sha256CopyId(started.worldId, "handout", handoutId)],
      threat_ids: [sha256CopyId(started.worldId, "threat", threatId)],
      picture_ids: [sha256CopyId(started.worldId, "picture", pictureId)],
      passage_book: "main",
      passage_section: "the-harbour-at-dusk",
      status: "upcoming",
      outcome: "none",
      outcome_note: "",
    });
    expect(typeof copied?.status_changed_at).toBe("string");
    expect(sceneById.get(secondSceneCopyId)).toMatchObject({
      chapter_id: chapterCopyId,
      title: "The bell tower",
      status: "upcoming",
      outcome: "none",
    });
    expect(worldScenes).toHaveLength(2);

    // The GM reads chapters and scenes; the player and the outsider
    // read none, and the player writes nothing.
    const gmReads = await gm.client
      .from("world_scenes")
      .select("id")
      .eq("world_id", started.worldId);
    expect(gmReads.error).toBeNull();
    expect(gmReads.data ?? []).toHaveLength(2);
    for (const person of [player, outsider]) {
      for (const table of ["world_chapters", "world_scenes"]) {
        const reads = await person.client
          .from(table)
          .select("id")
          .eq("world_id", started.worldId);
        expect(reads.error).toBeNull();
        expect(reads.data ?? []).toEqual([]);
      }
    }
    const playerInsert = await player.client
      .from("world_chapters")
      .insert({ world_id: started.worldId, title: "Player chapter" })
      .select("id");
    expect(playerInsert.error).not.toBeNull();
    expect(playerInsert.data ?? []).toEqual([]);
    const playerUpdate = await player.client
      .from("world_scenes")
      .update({ status: "in_play" })
      .eq("id", sceneCopyId)
      .select("id");
    expect(playerUpdate.error).toBeNull();
    expect(playerUpdate.data ?? []).toEqual([]);
    const playerDelete = await player.client
      .from("world_chapters")
      .delete()
      .eq("id", chapterCopyId)
      .select("id");
    expect(playerDelete.error).toBeNull();
    expect(playerDelete.data ?? []).toEqual([]);

    // Two scenes of one world in play at once: both updates land
    // and both rows read in play, their status stamps restamped.
    const stampBefore = copied?.status_changed_at as string;
    for (const copyId of [sceneCopyId, secondSceneCopyId]) {
      const inPlay = await gm.client
        .from("world_scenes")
        .update({ status: "in_play" })
        .eq("id", copyId)
        .select("id, status")
        .single();
      expect(inPlay.error).toBeNull();
      expect(inPlay.data).toMatchObject({ status: "in_play" });
    }
    const inPlayRows = await gm.client
      .from("world_scenes")
      .select("id, status, status_changed_at")
      .eq("world_id", started.worldId)
      .order("sort_order", { ascending: true });
    expect(inPlayRows.error).toBeNull();
    expect(inPlayRows.data).toHaveLength(2);
    for (const row of inPlayRows.data ?? []) {
      expect(row.status).toBe("in_play");
      // Restamped at the status change, strictly after the copy's
      // stamp: a stamp trigger that never fired would leave the
      // copy-time value here and fail.
      expect(String(row.status_changed_at) > stampBefore).toBe(true);
    }

    // Unknown status and outcome values are refused as shape
    // violations, and the rows are unchanged afterwards.
    for (const bad of [
      { status: "bogus" },
      { outcome: "bogus" },
    ]) {
      const refused = await gm.client
        .from("world_scenes")
        .insert({
          world_id: started.worldId,
          chapter_id: chapterCopyId,
          title: "Bad state",
          ...bad,
        })
        .select("id");
      expect(refused.error).not.toBeNull();
      expect(refused.error?.code).toBe("23514");
      expect(refused.data ?? []).toEqual([]);
    }

    // A GM-made world scene starts upcoming with no outcome, and
    // deleting its chapter deletes it while the copied scenes stay.
    const gmChapterId = await insertRowAs(gm, "world_chapters", {
      world_id: started.worldId,
      title: "Made in play",
    });
    const gmScene = await gm.client
      .from("world_scenes")
      .insert({
        world_id: started.worldId,
        chapter_id: gmChapterId,
        title: "An improvised set piece",
      })
      .select("id, status, outcome, outcome_note")
      .single();
    expect(gmScene.error).toBeNull();
    expect(gmScene.data).toMatchObject({
      status: "upcoming",
      outcome: "none",
      outcome_note: "",
    });
    const gmSceneId = (gmScene.data as { id: string }).id;
    const deletedChapter = await gm.client
      .from("world_chapters")
      .delete()
      .eq("id", gmChapterId)
      .select("id");
    expect(deletedChapter.error).toBeNull();
    expect(deletedChapter.data).toEqual([{ id: gmChapterId }]);
    const gmSceneGone = await gm.client
      .from("world_scenes")
      .select("id")
      .eq("id", gmSceneId);
    expect(gmSceneGone.data ?? []).toEqual([]);
    const copiedStay = await gm.client
      .from("world_scenes")
      .select("id")
      .eq("world_id", started.worldId);
    expect(copiedStay.data ?? []).toHaveLength(2);
  });
});
