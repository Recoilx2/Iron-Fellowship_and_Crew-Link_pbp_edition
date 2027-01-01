import { afterEach, describe, expect, it } from "vitest";

import { CampaignType } from "api-calls/campaign/_campaign.type";
import { startFromPlayset } from "api-calls/playsets/startFromPlayset";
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

/** A picture library record inside one adventure's folder, named by its digest. */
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
    original_file_name: `${label}.png`,
    package_path: `pictures/${label}.png`,
    mime_type: "image/png",
    size_bytes: 12345,
    width: 800,
    height: 600,
    caption: label,
    tags: [label],
    kind: "portrait",
  });
}

/** One row of a table, read as the signed-in person; a refusal fails the test. */
async function rowAs(
  person: LivePerson,
  table: string,
  id: string
): Promise<Record<string, unknown>> {
  const { data, error } = await person.client
    .from(table)
    .select("*")
    .eq("id", id)
    .single();
  expect(error).toBeNull();
  if (!data) throw new Error(`${table} row ${id} is gone`);
  return data as Record<string, unknown>;
}

// Seam under test: item picture references (#820) through the data API
// as signed-in people -- places, NPCs and lore entries naming library
// pictures (a place also naming its hex map background) and the copy
// into a new campaign world at start (deterministic picture copies, in
// order, strays dropped), deleting a picture leaves every list and
// background that named it without it on both sides, and a picture that
// is a handout's only content is refused until the handout or the
// adventure itself goes. They skip without a stack, like every other
// live test.
describe.skipIf(!config)("item picture references end to end", () => {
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

  it("copies place, NPC and lore picture lists and a place's map background at start, in order and dropping strays", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "gm"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Picture Refs Adventure",
      playsetIds
    );
    const otherPlaysetId = await insertPlaysetAs(
      creator,
      "Another Picture Adventure",
      playsetIds
    );
    await shareAdventure(cfg, playsetId);

    const portraitId = await insertPictureAs(creator, playsetId, "anselm");
    const backgroundId = await insertPictureAs(creator, playsetId, "saltmere");
    const lorePictureId = await insertPictureAs(creator, playsetId, "bell");
    const foreignPictureId = await insertPictureAs(
      creator,
      otherPlaysetId,
      "elsewhere"
    );

    const placeId = await insertRowAs(creator, "playset_locations", {
      playset_id: playsetId,
      name: "Saltmere harbour",
      picture_ids: [portraitId, foreignPictureId, STRAY_ID],
      map_background_picture_id: backgroundId,
    });
    const npcId = await insertRowAs(creator, "playset_npcs", {
      playset_id: playsetId,
      name: "Brother Anselm",
      picture_ids: [portraitId, backgroundId],
    });
    const loreId = await insertRowAs(creator, "playset_lore", {
      playset_id: playsetId,
      name: "The drowned bell",
      picture_ids: [lorePictureId, foreignPictureId],
    });

    await signSingletonInAs(gm);
    const started = await startFromPlayset({
      playsetId,
      campaignName: "Picture Refs Campaign",
      campaignType: CampaignType.Guided,
      rulesetId: "classic",
    });
    campaignIds.push(started.campaignId);
    worldIds.push(started.worldId);

    // The pictures step runs first (position 10), so every reference is
    // remapped to the copy it has already written.
    const copy = (kind: string, id: string) =>
      sha256CopyId(started.worldId, kind, id);

    const worldPlaces = await readAsAdmin(
      cfg,
      "world_locations",
      "world_id",
      started.worldId
    );
    expect(worldPlaces).toHaveLength(1);
    expect(worldPlaces[0]).toMatchObject({
      id: copy("location", placeId),
      picture_ids: [copy("picture", portraitId)],
      map_background_picture_id: copy("picture", backgroundId),
      // The old-style names still copy as they always did.
      image_filenames: [],
      map_background_image_filename: null,
    });

    const worldNpcs = await readAsAdmin(
      cfg,
      "world_npcs",
      "world_id",
      started.worldId
    );
    expect(worldNpcs).toHaveLength(1);
    expect(worldNpcs[0]).toMatchObject({
      id: copy("npc", npcId),
      picture_ids: [copy("picture", portraitId), copy("picture", backgroundId)],
    });

    const worldLore = await readAsAdmin(
      cfg,
      "world_lore",
      "world_id",
      started.worldId
    );
    expect(worldLore).toHaveLength(1);
    expect(worldLore[0]).toMatchObject({
      id: copy("lore", loreId),
      picture_ids: [copy("picture", lorePictureId)],
    });
  });

  it("unsets a deleted picture from every list and background that named it, on both sides", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "gm"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Unlink Adventure",
      playsetIds
    );
    await shareAdventure(cfg, playsetId);

    const keptId = await insertPictureAs(creator, playsetId, "kept");
    const doomedId = await insertPictureAs(creator, playsetId, "doomed");

    const placeId = await insertRowAs(creator, "playset_locations", {
      playset_id: playsetId,
      name: "The harbour",
      picture_ids: [keptId, doomedId],
      map_background_picture_id: doomedId,
    });
    const npcId = await insertRowAs(creator, "playset_npcs", {
      playset_id: playsetId,
      name: "Anselm",
      picture_ids: [doomedId],
    });
    const loreId = await insertRowAs(creator, "playset_lore", {
      playset_id: playsetId,
      name: "The bell",
      picture_ids: [doomedId, keptId],
    });
    const threatId = await insertRowAs(creator, "playset_threats", {
      playset_id: playsetId,
      name: "The tide",
      picture_ids: [doomedId],
    });
    const chapterId = await insertRowAs(creator, "playset_chapters", {
      playset_id: playsetId,
      title: "Arrival",
      summary: "The party reaches the harbour.",
      sort_order: 10,
    });
    const sceneId = await insertRowAs(creator, "playset_scenes", {
      playset_id: playsetId,
      chapter_id: chapterId,
      title: "The harbour at dusk",
      sort_order: 10,
      picture_ids: [doomedId],
    });

    const { error: deleteError } = await creator.client
      .from("playset_pictures")
      .delete()
      .eq("id", doomedId);
    expect(deleteError).toBeNull();

    expect(await rowAs(creator, "playset_locations", placeId)).toMatchObject({
      picture_ids: [keptId],
      map_background_picture_id: null,
    });
    expect(await rowAs(creator, "playset_npcs", npcId)).toMatchObject({
      picture_ids: [],
    });
    expect(await rowAs(creator, "playset_lore", loreId)).toMatchObject({
      picture_ids: [keptId],
    });
    expect(await rowAs(creator, "playset_threats", threatId)).toMatchObject({
      picture_ids: [],
    });
    expect(await rowAs(creator, "playset_scenes", sceneId)).toMatchObject({
      picture_ids: [],
    });

    // The same on the campaign side: a GM deletes a world picture and
    // nothing keeps naming it.
    await signSingletonInAs(gm);
    const started = await startFromPlayset({
      playsetId,
      campaignName: "Unlink Campaign",
      campaignType: CampaignType.Guided,
      rulesetId: "classic",
    });
    campaignIds.push(started.campaignId);
    worldIds.push(started.worldId);

    const worldPlaceId = sha256CopyId(started.worldId, "location", placeId);
    const worldPictureId = sha256CopyId(started.worldId, "picture", keptId);
    // The doomed picture is already gone on the adventure side, so the
    // world never held a copy of it: the place copied with its stray
    // dropped and no background.
    expect(await rowAs(gm, "world_locations", worldPlaceId)).toMatchObject({
      picture_ids: [worldPictureId],
      map_background_picture_id: null,
    });

    const { error: worldDeleteError } = await gm.client
      .from("world_pictures")
      .delete()
      .eq("id", worldPictureId);
    expect(worldDeleteError).toBeNull();
    expect(await rowAs(gm, "world_locations", worldPlaceId)).toMatchObject({
      picture_ids: [],
    });
    const worldNpcs = await readAsAdmin(
      cfg,
      "world_npcs",
      "world_id",
      started.worldId
    );
    expect(worldNpcs).toHaveLength(1);
    expect(worldNpcs[0]).toMatchObject({ picture_ids: [] });
  });

  it("refuses to delete a picture that is a handout's only content, naming the handout, until the handout goes", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Only Content Adventure",
      playsetIds
    );
    const pictureId = await insertPictureAs(creator, playsetId, "handout");
    const handoutId = await insertRowAs(creator, "playset_handouts", {
      playset_id: playsetId,
      title: "The abbey map",
      text: "",
      picture_id: pictureId,
    });

    const { error: refused } = await creator.client
      .from("playset_pictures")
      .delete()
      .eq("id", pictureId);
    expect(refused?.code).toBe("23514");
    expect(refused?.message).toContain("The abbey map");

    // The picture and its handout are both still there.
    expect(await rowAs(creator, "playset_pictures", pictureId)).toMatchObject({
      id: pictureId,
    });
    expect(await rowAs(creator, "playset_handouts", handoutId)).toMatchObject({
      picture_id: pictureId,
    });

    // A handout that also holds text does not hold the picture back.
    await creator.client
      .from("playset_handouts")
      .update({ text: "An old chart of the abbey." })
      .eq("id", handoutId);
    const { error: allowed } = await creator.client
      .from("playset_pictures")
      .delete()
      .eq("id", pictureId);
    expect(allowed).toBeNull();
  });

  it("deletes an adventure and a world that each hold a picture-only handout", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "gm"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Doomed Adventure",
      playsetIds
    );
    await shareAdventure(cfg, playsetId);
    const pictureId = await insertPictureAs(creator, playsetId, "only");
    await insertRowAs(creator, "playset_handouts", {
      playset_id: playsetId,
      title: "The only handout",
      text: "",
      picture_id: pictureId,
    });

    // A world holding the copy of that picture-only handout deletes too.
    await signSingletonInAs(gm);
    const started = await startFromPlayset({
      playsetId,
      campaignName: "Doomed Campaign",
      campaignType: CampaignType.Guided,
      rulesetId: "classic",
    });
    campaignIds.push(started.campaignId);
    worldIds.push(started.worldId);

    const { error: worldError } = await adminClient(cfg)
      .from("worlds")
      .delete()
      .eq("id", started.worldId);
    expect(worldError).toBeNull();
    worldIds = [];

    const { error: playsetError } = await adminClient(cfg)
      .from("playsets")
      .delete()
      .eq("id", playsetId);
    expect(playsetError).toBeNull();
    playsetIds = playsetIds.filter((id) => id !== playsetId);
  });
});
