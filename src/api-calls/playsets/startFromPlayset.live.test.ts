import { afterEach, describe, expect, it } from "vitest";

import { CampaignType } from "api-calls/campaign/_campaign.type";
import { encodeNoteContent } from "api-calls/notes/noteContent";
import { createPlaysetLocation } from "api-calls/playsets/createPlaysetLocation";
import { createPlaysetLore } from "api-calls/playsets/createPlaysetLore";
import { createPlaysetNPC } from "api-calls/playsets/createPlaysetNPC";
import { createPlaysetPlotStep } from "api-calls/playsets/playsetPlotSteps";
import { createPlaysetRandomTable } from "api-calls/playsets/playsetRandomTables";
import { ensurePlaysetLocationNotes } from "api-calls/playsets/ensurePlaysetLocationNotes";
import { ensurePlaysetLoreNotes } from "api-calls/playsets/ensurePlaysetLoreNotes";
import { ensurePlaysetNPCNotes } from "api-calls/playsets/ensurePlaysetNPCNotes";
import { setPlaysetLocationGMDetails } from "api-calls/playsets/setPlaysetLocationGMDetails";
import { setPlaysetNPCGMDetails } from "api-calls/playsets/setPlaysetNPCGMDetails";
import { PLAYSET_IMAGES_BUCKET } from "api-calls/playsets/playsetImages";
import {
  completePlaysetImageCopy,
  startFromPlayset,
} from "api-calls/playsets/startFromPlayset";
import { updatePlayset } from "api-calls/playsets/updatePlayset";
import { updatePlaysetLocation } from "api-calls/playsets/updatePlaysetLocation";
import {
  adminClient,
  createPerson,
  deletePerson,
  grantMembership,
  liveStackConfig,
  personClient,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  insertPlaysetAs,
  readAsAdmin,
  setNoteContentAs,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";
import { createHash } from "node:crypto";

const config = liveStackConfig();

// The copy-id derivation (#649), recomputed independently of Postgres:
// the first 128 bits of the SHA-256 of `${world}:${kind}:${oldId}`,
// hyphenated as a uuid. Asserting copied ids against this through the
// real start-from-playset path proves the database helper derives
// them this way — deterministic for the same inputs, and different
// when the world or the item kind differs.
const sha256CopyId = (worldId: string, kind: string, oldId: string) => {
  const hex = createHash("sha256")
    .update(`${worldId}:${kind}:${oldId}`, "utf8")
    .digest("hex")
    .slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

interface SeededPlayset {
  playsetId: string;
  parentLocationId: string;
  childLocationId: string;
  npcId: string;
  loreId: string;
  weatherTableId: string;
  omenTableId: string;
  // Playset plot step ids in story order (lowest sort order first).
  plotStepIdsInOrder: string[];
  contents: Record<string, string>;
  noteIds: Record<string, string>;
}

// Seam under test: starting a campaign from a playset (#371, #372). A
// GM who did not create the playset starts from it through
// startFromPlayset and gets a campaign linked to a new world holding
// copies of its locations (hex maps and parents remapped), NPCs (voice
// and last location remapped), lore, GM details, public and GM-only
// notes with their contents, sharing flags and introduction, its
// random tables (ranges and sharing flags kept) and its plot steps
// (order and GM-only details kept, done flags cleared), and the
// playset's content filter — preset id and rule lines — onto the new
// campaign (#488), leaving the playset's filter unchanged. The copy
// is independent in both directions, two starts give two worlds, and
// a failure leaves no campaign or world behind.
describe.skipIf(!config)("starting a campaign from a playset", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];
  let campaignIds: string[] = [];
  let worldIds: string[] = [];
  let copiedRulesetIds: string[] = [];
  let uploadedImagePaths: string[] = [];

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

  // Stores one object in the playset-images bucket as the creator's
  // uploads would land there (#485), so the read grant checks below
  // download real bytes, not just names.
  const uploadPlaysetImageAsAdmin = async (path: string) => {
    const { error } = await adminClient(cfg)
      .storage.from(PLAYSET_IMAGES_BUCKET)
      .upload(
        path,
        new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
        { contentType: "image/png", upsert: true }
      );
    if (error) throw error;
    uploadedImagePaths.push(path);
  };

  // Whether the person can download the object. A storage policy that
  // hides an object answers like a missing one (400 with statusCode
  // "404", code NoSuchKey), so a refusal is told from a genuinely
  // missing object by reading the same path as the service role: an
  // object only the admin can read was refused, and anything else
  // (network, server, an object that was never uploaded) throws.
  const canReadPlaysetImage = async (person: LivePerson, path: string) => {
    const { data, error } = await person.client.storage
      .from(PLAYSET_IMAGES_BUCKET)
      .download(path);
    if (!error) return data !== null;
    const statusCode = Number(
      (error as { statusCode?: string }).statusCode
    );
    if (statusCode !== 400 && statusCode !== 403 && statusCode !== 404) {
      throw error;
    }
    const { data: asAdmin, error: adminError } = await adminClient(cfg)
      .storage.from(PLAYSET_IMAGES_BUCKET)
      .download(path);
    if (adminError || !asAdmin) throw error;
    return false;
  };

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    // Every cleanup row delete's error is collected and asserted at the
    // end (#987): unchecked, a failed delete (the copied ruleset row,
    // deleted while its campaign still existed) leaked a row every run.
    const cleanupErrors: string[] = [];
    const deleteChecked = async (
      table: "worlds" | "campaigns" | "playsets" | "rulesets",
      ids: string[]
    ) => {
      if (ids.length === 0) return;
      const { error } = await adminClient(cfg)
        .from(table)
        .delete()
        .in("id", ids);
      if (error) cleanupErrors.push(`${table}: ${error.message}`);
    };
    if (uploadedImagePaths.length > 0) {
      const { error: storageError } = await adminClient(cfg)
        .storage.from(PLAYSET_IMAGES_BUCKET)
        .remove(uploadedImagePaths);
      if (storageError) {
        cleanupErrors.push(`storage: ${storageError.message}`);
      }
      uploadedImagePaths = [];
    }
    await deleteChecked("worlds", worldIds);
    worldIds = [];
    await deleteChecked("campaigns", campaignIds);
    campaignIds = [];
    await deleteChecked("playsets", playsetIds);
    playsetIds = [];
    // The copied ruleset goes last: a campaign still referencing it
    // blocks the delete (ON DELETE RESTRICT) (#987).
    await deleteChecked("rulesets", copiedRulesetIds);
    copiedRulesetIds = [];
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
    expect(cleanupErrors).toEqual([]);
  });

  const encoded = (text: string) =>
    encodeNoteContent(new TextEncoder().encode(text));

  async function seedPlayset(creator: LivePerson): Promise<SeededPlayset> {
    const playsetId = await insertPlaysetAs(
      creator,
      "Harbour Playset",
      playsetIds
    );
    const { error: introError } = await creator.client
      .from("playsets")
      .update({
        description: "A harbour mystery",
        introduction: "Welcome to the harbour.",
      })
      .eq("id", playsetId);
    if (introError) throw introError;

    const contents = {
      parentPublic: encoded("parent public note"),
      parentGm: encoded("parent gm note"),
      childPublic: encoded("child public note"),
      childGm: encoded("child gm note"),
      npcPublic: encoded("npc public note"),
      npcGm: encoded("npc gm note"),
      lorePublic: encoded("lore public note"),
      loreGm: encoded("lore gm note"),
    };

    await signSingletonInAs(creator);
    const parent = await createPlaysetLocation({
      playsetId,
      name: "Harbour Town",
      imageFilenames: ["harbour.png"],
      mapBackgroundImageFilename: "harbour-map.png",
      sharedWithPlayers: true,
      mapRows: 4,
      mapCols: 5,
      mapHexSize: 42,
    });
    const child = await createPlaysetLocation({
      playsetId,
      name: "Lighthouse",
      parentLocationId: parent.id,
      sharedWithPlayers: false,
    });
    // The parent's hex map names the child in one cell.
    await updatePlaysetLocation({
      locationId: parent.id,
      map: {
        "0": {
          "1": { type: "location", locationIds: [child.id] },
          "2": { type: "path" },
          "3": null,
        },
      },
    });
    await setPlaysetLocationGMDetails({
      locationId: parent.id,
      fields: { danger: "low" },
      descriptor: "A busy harbour",
      trouble: "The tide floods the lower streets",
      locationFeatures: "Old lighthouse",
    });

    const npc = await createPlaysetNPC({
      playsetId,
      name: "Miri",
      imageFilenames: ["miri.png"],
      voice: "Low and unhurried",
      pronouns: "she/her",
      species: "Human",
      callsign: "Lantern",
      sharedWithPlayers: false,
      lastLocationId: child.id,
    });
    await setPlaysetNPCGMDetails({
      npcId: npc.id,
      goal: "Keep the harbour lights lit",
      role: "Harbour master",
      descriptor: "Salt-stained coat",
      disposition: "Wary",
      activity: "Patrolling the quay",
      firstLook: "A lantern over one shoulder",
      revealedAspect: "She was once a pirate",
    });

    const lore = await createPlaysetLore({
      playsetId,
      name: "The Sunken Vault",
      imageFilenames: ["vault.png"],
      sharedWithPlayers: false,
      tags: ["harbour", "old"],
    });

    const parentNotes = await ensurePlaysetLocationNotes({
      playsetId,
      locationId: parent.id,
    });
    await setNoteContentAs(creator, parentNotes.publicNoteId, contents.parentPublic);
    await setNoteContentAs(creator, parentNotes.gmNoteId, contents.parentGm);
    const childNotes = await ensurePlaysetLocationNotes({
      playsetId,
      locationId: child.id,
    });
    await setNoteContentAs(creator, childNotes.publicNoteId, contents.childPublic);
    await setNoteContentAs(creator, childNotes.gmNoteId, contents.childGm);
    const npcNotes = await ensurePlaysetNPCNotes({
      playsetId,
      npcId: npc.id,
    });
    await setNoteContentAs(creator, npcNotes.publicNoteId, contents.npcPublic);
    await setNoteContentAs(creator, npcNotes.gmNoteId, contents.npcGm);
    const loreNotes = await ensurePlaysetLoreNotes({
      playsetId,
      loreId: lore.id,
    });
    await setNoteContentAs(creator, loreNotes.publicNoteId, contents.lorePublic);
    await setNoteContentAs(creator, loreNotes.gmNoteId, contents.loreGm);

    const weather = await createPlaysetRandomTable({
      playsetId,
      name: "Harbour Weather",
      sharedWithPlayers: true,
      dieSize: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });
    const omens = await createPlaysetRandomTable({
      playsetId,
      name: "Hidden Omens",
      sharedWithPlayers: false,
      dieSize: null,
      rows: [{ low: 1, high: 100, result: "Something stirs" }],
    });

    // Plot steps created out of story order, with the first story
    // step already done in the playset: the copy must keep the order
    // and GM-only details but clear every done flag (#372).
    const thirdStep = await createPlaysetPlotStep({
      playsetId,
      title: "The fleet sails",
      summary: "The harbour empties at dusk.",
      details: "Only the GM knows the tide will turn.",
      sortOrder: 30,
    });
    const firstStep = await createPlaysetPlotStep({
      playsetId,
      title: "The bell tolls",
      summary: "Everyone gathers in the square.",
      details: "Miri rings it herself.",
      sortOrder: 10,
      done: true,
    });
    const secondStep = await createPlaysetPlotStep({
      playsetId,
      title: "The tide floods",
      summary: "Water takes the lower streets.",
      details: "The lighthouse keeper knows a way up.",
      sortOrder: 20,
    });

    return {
      playsetId,
      parentLocationId: parent.id,
      childLocationId: child.id,
      npcId: npc.id,
      loreId: lore.id,
      weatherTableId: weather.id,
      omenTableId: omens.id,
      plotStepIdsInOrder: [firstStep.id, secondStep.id, thirdStep.id],
      contents,
      noteIds: {
        parentPublic: parentNotes.publicNoteId,
        parentGm: parentNotes.gmNoteId,
        childPublic: childNotes.publicNoteId,
        childGm: childNotes.gmNoteId,
        npcPublic: npcNotes.publicNoteId,
        npcGm: npcNotes.gmNoteId,
        lorePublic: loreNotes.publicNoteId,
        loreGm: loreNotes.gmNoteId,
      },
    };
  }

  async function noteContentOf(noteId: string) {
    const rows = await readAsAdmin(cfg, "world_note_contents", "note_id", noteId);
    expect(rows).toHaveLength(1);
    return rows[0].content;
  }

  async function copiedNotes(worldId: string, column: string, itemId: string) {
    const rows = await readAsAdmin(cfg, "world_notes", column, itemId);
    const inWorld = rows.filter((row) => row.world_id === worldId);
    expect(inWorld).toHaveLength(2);
    const bySide = new Map(inWorld.map((row) => [row.gm_only, row]));
    return { pub: bySide.get(false), gm: bySide.get(true) };
  }

  it("copies a non-creator's playset into a new world with every id remapped", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const player = track(await createPerson(cfg, "player"));
    const seeded = await seedPlayset(creator);

    await signSingletonInAs(gm);
    const result = trackStart(
      await startFromPlayset({
        playsetId: seeded.playsetId,
        campaignName: "Harbour Campaign",
        campaignType: CampaignType.Guided,
        rulesetId: "classic",
      })
    );

    const campaigns = await readAsAdmin(cfg, "campaigns", "id", result.campaignId);
    expect(campaigns).toHaveLength(1);
    expect(campaigns[0]).toMatchObject({
      name: "Harbour Campaign",
      type: "guided",
      ruleset_id: "classic",
      world_id: result.worldId,
      created_by: gm.userId,
    });
    // The campaign came through the create-campaign path (#284): its
    // founder membership (a GM, as for every guided campaign, #699) and
    // starting channels bootstrapped with it.
    const members = await readAsAdmin(
      cfg,
      "campaign_members",
      "campaign_id",
      result.campaignId
    );
    expect(members).toEqual([
      expect.objectContaining({ user_id: gm.userId, role: "gm" }),
    ]);
    const channels = await readAsAdmin(
      cfg,
      "chat_channels",
      "campaign_id",
      result.campaignId
    );
    expect(channels).toHaveLength(2);
    expect(channels.map((row) => row.name).sort()).toEqual([
      "In character",
      "Out of character",
    ]);
    expect(channels.every((row) => row.is_starting)).toBe(true);

    const worlds = await readAsAdmin(cfg, "worlds", "id", result.worldId);
    expect(worlds).toHaveLength(1);
    expect(worlds[0].name).toBe("Harbour Playset");
    // The playset description is plain text, but worlds.description
    // holds a base64 Yjs document, so the copy leaves it null like
    // any app-created world (review of PR #647).
    expect(worlds[0].description).toBeNull();
    // The world's setting follows the campaign's ruleset profile, as
    // every app-created world does (#277).
    expect(worlds[0].setting_key).toBe("ironlands");
    expect(worlds[0].introduction).toBe("Welcome to the harbour.");
    expect(worlds[0].owner_ids).toEqual([gm.userId]);

    const locations = await readAsAdmin(cfg, "world_locations", "world_id", result.worldId);
    expect(locations).toHaveLength(2);
    const parentCopy = locations.find((row) => row.name === "Harbour Town");
    const childCopy = locations.find((row) => row.name === "Lighthouse");
    expect(parentCopy).toBeTruthy();
    expect(childCopy).toBeTruthy();
    expect(parentCopy.id).not.toBe(seeded.parentLocationId);
    expect(childCopy.id).not.toBe(seeded.childLocationId);
    // Each copied id is the SHA-256 derivation for its kind (#649):
    // recomputing it here must give the id the copy landed on.
    expect(parentCopy.id).toBe(
      sha256CopyId(result.worldId, "location", seeded.parentLocationId)
    );
    expect(childCopy.id).toBe(
      sha256CopyId(result.worldId, "location", seeded.childLocationId)
    );
    // Sharing flags keep their values, and the child's parent names the
    // copied parent, never the playset row.
    expect(parentCopy.shared_with_players).toBe(true);
    expect(childCopy.shared_with_players).toBe(false);
    // Image filenames ride along onto the copied rows (#373): the
    // same names under the new world's folders, where the browser
    // copies the files right after the start.
    expect(parentCopy.image_filenames).toEqual(["harbour.png"]);
    expect(parentCopy.map_background_image_filename).toBe("harbour-map.png");
    expect(parentCopy).toMatchObject({
      map_rows: 4,
      map_cols: 5,
      map_hex_size: 42,
    });
    expect(childCopy.parent_location_id).toBe(parentCopy.id);
    expect(parentCopy.parent_location_id).toBeNull();
    // The hex map cell names the copied child; the path and empty
    // cells ride through unchanged.
    expect(parentCopy.map["0"]["1"]).toEqual({
      type: "location",
      locationIds: [childCopy.id],
    });
    expect(parentCopy.map["0"]["2"]).toEqual({ type: "path" });
    expect(parentCopy.map["0"]["3"]).toBeNull();

    const locationDetails = await readAsAdmin(
      cfg,
      "world_location_gm_details",
      "location_id",
      parentCopy.id
    );
    expect(locationDetails).toHaveLength(1);
    expect(locationDetails[0]).toMatchObject({
      fields: { danger: "low" },
      descriptor: "A busy harbour",
      trouble: "The tide floods the lower streets",
      location_features: "Old lighthouse",
    });

    const npcs = await readAsAdmin(cfg, "world_npcs", "world_id", result.worldId);
    expect(npcs).toHaveLength(1);
    expect(npcs[0].id).not.toBe(seeded.npcId);
    expect(npcs[0].id).toBe(
      sha256CopyId(result.worldId, "npc", seeded.npcId)
    );
    expect(npcs[0]).toMatchObject({
      name: "Miri",
      image_filenames: ["miri.png"],
      voice: "Low and unhurried",
      pronouns: "she/her",
      species: "Human",
      callsign: "Lantern",
      shared_with_players: false,
      last_location_id: childCopy.id,
    });
    const npcDetails = await readAsAdmin(
      cfg,
      "world_npc_gm_details",
      "npc_id",
      npcs[0].id
    );
    expect(npcDetails).toHaveLength(1);
    expect(npcDetails[0]).toMatchObject({
      goal: "Keep the harbour lights lit",
      role: "Harbour master",
      descriptor: "Salt-stained coat",
      disposition: "Wary",
      activity: "Patrolling the quay",
      first_look: "A lantern over one shoulder",
      revealed_aspect: "She was once a pirate",
    });

    const loreRows = await readAsAdmin(cfg, "world_lore", "world_id", result.worldId);
    expect(loreRows).toHaveLength(1);
    expect(loreRows[0].id).not.toBe(seeded.loreId);
    expect(loreRows[0].id).toBe(
      sha256CopyId(result.worldId, "lore", seeded.loreId)
    );
    expect(loreRows[0]).toMatchObject({
      name: "The Sunken Vault",
      image_filenames: ["vault.png"],
      shared_with_players: false,
      tags: ["harbour", "old"],
    });

    // Random tables copied with their ranges, die sizes and sharing
    // flags, under fresh ids (#372).
    const worldTables = await readAsAdmin(
      cfg,
      "world_random_tables",
      "world_id",
      result.worldId
    );
    expect(worldTables).toHaveLength(2);
    const weatherCopy = worldTables.find((row) => row.name === "Harbour Weather");
    const omenCopy = worldTables.find((row) => row.name === "Hidden Omens");
    expect(weatherCopy).toBeTruthy();
    expect(omenCopy).toBeTruthy();
    expect(weatherCopy.id).not.toBe(seeded.weatherTableId);
    expect(omenCopy.id).not.toBe(seeded.omenTableId);
    expect(weatherCopy.id).toBe(
      sha256CopyId(result.worldId, "random_table", seeded.weatherTableId)
    );
    expect(omenCopy.id).toBe(
      sha256CopyId(result.worldId, "random_table", seeded.omenTableId)
    );
    expect(weatherCopy).toMatchObject({
      shared_with_players: true,
      die_size: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });
    expect(omenCopy).toMatchObject({
      shared_with_players: false,
      die_size: null,
      rows: [{ low: 1, high: 100, result: "Something stirs" }],
    });

    // Plot steps copied in story order with their summaries and
    // GM-only details, every done flag cleared even though the
    // playset's first step is done (#372).
    const worldSteps = await readAsAdmin(
      cfg,
      "world_plot_steps",
      "world_id",
      result.worldId
    );
    const stepsInOrder = [...worldSteps].sort(
      (a, b) => a.sort_order - b.sort_order
    );
    expect(stepsInOrder.map((row) => row.title)).toEqual([
      "The bell tolls",
      "The tide floods",
      "The fleet sails",
    ]);
    expect(stepsInOrder.map((row) => row.sort_order)).toEqual([10, 20, 30]);
    expect(stepsInOrder.every((row) => row.done === false)).toBe(true);
    expect(stepsInOrder.map((row) => row.details)).toEqual([
      "Miri rings it herself.",
      "The lighthouse keeper knows a way up.",
      "Only the GM knows the tide will turn.",
    ]);
    expect(stepsInOrder.map((row) => row.summary)).toEqual([
      "Everyone gathers in the square.",
      "Water takes the lower streets.",
      "The harbour empties at dusk.",
    ]);
    const copiedStepIds = new Set(stepsInOrder.map((row) => row.id));
    for (const playsetStepId of seeded.plotStepIdsInOrder) {
      expect(copiedStepIds.has(playsetStepId)).toBe(false);
    }
    expect(stepsInOrder.map((row) => row.id)).toEqual(
      seeded.plotStepIdsInOrder.map((playsetStepId) =>
        sha256CopyId(result.worldId, "plot_step", playsetStepId)
      )
    );

    // Every item's public and GM-only notes copied with their contents.
    const parentNotes = await copiedNotes(result.worldId, "location_id", parentCopy.id);
    expect(await noteContentOf(parentNotes.pub.id)).toBe(seeded.contents.parentPublic);
    expect(await noteContentOf(parentNotes.gm.id)).toBe(seeded.contents.parentGm);
    const childNotes = await copiedNotes(result.worldId, "location_id", childCopy.id);
    expect(await noteContentOf(childNotes.pub.id)).toBe(seeded.contents.childPublic);
    expect(await noteContentOf(childNotes.gm.id)).toBe(seeded.contents.childGm);
    const npcNotes = await copiedNotes(result.worldId, "npc_id", npcs[0].id);
    expect(await noteContentOf(npcNotes.pub.id)).toBe(seeded.contents.npcPublic);
    expect(await noteContentOf(npcNotes.gm.id)).toBe(seeded.contents.npcGm);
    const loreNotes = await copiedNotes(result.worldId, "lore_id", loreRows[0].id);
    expect(await noteContentOf(loreNotes.pub.id)).toBe(seeded.contents.lorePublic);
    expect(await noteContentOf(loreNotes.gm.id)).toBe(seeded.contents.loreGm);

    // The copied notes' ids use the same derivation, with kind "note".
    expect(parentNotes.pub.id).toBe(
      sha256CopyId(result.worldId, "note", seeded.noteIds.parentPublic)
    );
    expect(parentNotes.gm.id).toBe(
      sha256CopyId(result.worldId, "note", seeded.noteIds.parentGm)
    );
    expect(childNotes.pub.id).toBe(
      sha256CopyId(result.worldId, "note", seeded.noteIds.childPublic)
    );
    expect(childNotes.gm.id).toBe(
      sha256CopyId(result.worldId, "note", seeded.noteIds.childGm)
    );
    expect(npcNotes.pub.id).toBe(
      sha256CopyId(result.worldId, "note", seeded.noteIds.npcPublic)
    );
    expect(npcNotes.gm.id).toBe(
      sha256CopyId(result.worldId, "note", seeded.noteIds.npcGm)
    );
    expect(loreNotes.pub.id).toBe(
      sha256CopyId(result.worldId, "note", seeded.noteIds.lorePublic)
    );
    expect(loreNotes.gm.id).toBe(
      sha256CopyId(result.worldId, "note", seeded.noteIds.loreGm)
    );

    // GM-only stays GM-only in the copy: a campaign player reads the
    // shared parent location and its public note, but neither the
    // unshared child nor any GM-only note.
    await grantMembership(cfg, result.campaignId, player.userId, "player");
    const { data: playerLocations } = await player.client
      .from("world_locations")
      .select("id")
      .eq("world_id", result.worldId);
    expect((playerLocations ?? []).map((row) => row.id)).toEqual([parentCopy.id]);
    const { data: playerNotes, error: playerNotesError } = await player.client
      .from("world_notes")
      .select("id,gm_only")
      .eq("world_id", result.worldId);
    expect(playerNotesError).toBeNull();
    expect(playerNotes ?? []).toEqual([
      expect.objectContaining({ id: parentNotes.pub.id, gm_only: false }),
    ]);

    // The copied hidden random table stays hidden from the player,
    // while the shared one reads through; copied plot steps are
    // GM-only, so the player reads none of them.
    const { data: playerTables, error: playerTablesError } =
      await player.client
        .from("world_random_tables")
        .select("id,name")
        .eq("world_id", result.worldId);
    expect(playerTablesError).toBeNull();
    expect(playerTables ?? []).toEqual([
      expect.objectContaining({ id: weatherCopy.id, name: "Harbour Weather" }),
    ]);
    const { data: playerSteps, error: playerStepsError } = await player.client
      .from("world_plot_steps")
      .select("id")
      .eq("world_id", result.worldId);
    expect(playerStepsError).toBeNull();
    expect(playerSteps ?? []).toEqual([]);
  });

  it("keeps the copy independent both ways, and two starts give two worlds", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const seeded = await seedPlayset(creator);

    await signSingletonInAs(gm);
    const first = trackStart(
      await startFromPlayset({
        playsetId: seeded.playsetId,
        campaignName: "First Harbour",
        campaignType: CampaignType.Guided,
      })
    );
    const second = trackStart(
      await startFromPlayset({
        playsetId: seeded.playsetId,
        campaignName: "Second Harbour",
        campaignType: CampaignType.Guided,
        rulesetId: "starforged",
      })
    );
    expect(second.worldId).not.toBe(first.worldId);
    expect(second.campaignId).not.toBe(first.campaignId);
    // A starforged start lands in the Forge setting, like any
    // app-created world under that ruleset (#277).
    const secondWorlds = await readAsAdmin(cfg, "worlds", "id", second.worldId);
    expect(secondWorlds[0].setting_key).toBe("the_forge");
    const secondCampaigns = await readAsAdmin(
      cfg,
      "campaigns",
      "id",
      second.campaignId
    );
    expect(secondCampaigns[0].ruleset_id).toBe("starforged");

    const firstLocations = await readAsAdmin(
      cfg,
      "world_locations",
      "world_id",
      first.worldId
    );
    const secondLocations = await readAsAdmin(
      cfg,
      "world_locations",
      "world_id",
      second.worldId
    );
    expect(firstLocations).toHaveLength(2);
    expect(secondLocations).toHaveLength(2);
    const firstIds = new Set(firstLocations.map((row) => row.id));
    for (const row of secondLocations) {
      expect(firstIds.has(row.id)).toBe(false);
    }

    // Changing the copy leaves the playset unchanged.
    const firstParent = firstLocations.find((row) => row.name === "Harbour Town");
    // The same playset row derives a different copy id in the second
    // world, each matching its own world's SHA-256 derivation (#649).
    expect(firstParent.id).toBe(
      sha256CopyId(first.worldId, "location", seeded.parentLocationId)
    );
    const { error: renameError } = await adminClient(cfg)
      .from("world_locations")
      .update({ name: "Renamed Copy" })
      .eq("id", firstParent.id);
    expect(renameError).toBeNull();
    const playsetParent = await readAsAdmin(
      cfg,
      "playset_locations",
      "id",
      seeded.parentLocationId
    );
    expect(playsetParent[0].name).toBe("Harbour Town");

    // Changing the playset afterwards leaves the world unchanged.
    const { error: playsetRenameError } = await adminClient(cfg)
      .from("playset_locations")
      .update({ name: "Renamed Playset Location" })
      .eq("id", seeded.parentLocationId);
    expect(playsetRenameError).toBeNull();
    const renamedCopy = await readAsAdmin(
      cfg,
      "world_locations",
      "id",
      firstParent.id
    );
    expect(renamedCopy[0].name).toBe("Renamed Copy");
    const secondParent = secondLocations.find((row) => row.name === "Harbour Town");
    expect(secondParent).toBeTruthy();
    expect(secondParent.id).toBe(
      sha256CopyId(second.worldId, "location", seeded.parentLocationId)
    );
    expect(secondParent.id).not.toBe(firstParent.id);
  });

  it("leaves no campaign or world behind when the start fails", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const seeded = await seedPlayset(creator);

    // Count only this test's rows: the live files run in parallel and
    // create and delete campaigns and worlds throughout, so whole
    // table counts race with them (review of PR #647).
    const doomedNames = [
      "Doomed Campaign",
      "Doomed Ruleset",
      "Doomed Midcopy",
    ];
    const scopedCounts = async () => {
      const { count: campaignCount, error: campaignError } =
        await adminClient(cfg)
          .from("campaigns")
          .select("id", { count: "exact", head: true })
          .eq("created_by", gm.userId)
          .in("name", doomedNames);
      if (campaignError) throw campaignError;
      const { count: worldCount, error: worldError } = await adminClient(cfg)
        .from("worlds")
        .select("id", { count: "exact", head: true })
        .contains("owner_ids", [gm.userId])
        .eq("name", "Harbour Playset");
      if (worldError) throw worldError;
      return { campaigns: campaignCount, worlds: worldCount };
    };
    const before = await scopedCounts();

    // Signed out, the RPC refuses outright: the copy reads playset
    // contents its caller could never read directly, so anon gets no
    // execute on it at all.
    const anon = personClient(cfg);
    const { error: anonError } = await anon.rpc("start_campaign_from_playset", {
      pid: seeded.playsetId,
      cname: "Anon Campaign",
      ctype: "guided",
      cruleset: "classic",
    });
    expect(anonError?.code).toBe("42501");

    await signSingletonInAs(gm);
    await expect(
      startFromPlayset({
        playsetId: "no-such-playset",
        campaignName: "Doomed Campaign",
        campaignType: CampaignType.Guided,
      })
    ).rejects.toThrow(expect.objectContaining({ code: "P0002" }));
    await expect(
      startFromPlayset({
        playsetId: seeded.playsetId,
        campaignName: "Doomed Ruleset",
        campaignType: CampaignType.Guided,
        rulesetId: "no-such-ruleset",
      })
    ).rejects.toThrow(expect.objectContaining({ code: "23503" }));

    // A failure mid-copy (after the campaign and world rows exist)
    // rolls both back: a malformed hex map makes the location copy
    // throw inside the same transaction.
    const { error: breakError } = await adminClient(cfg)
      .from("playset_locations")
      .update({ map: "not-a-hex-map" })
      .eq("id", seeded.parentLocationId);
    expect(breakError).toBeNull();
    await expect(
      startFromPlayset({
        playsetId: seeded.playsetId,
        campaignName: "Doomed Midcopy",
        campaignType: CampaignType.Guided,
      })
    ).rejects.toThrow(expect.objectContaining({ code: "22023" }));

    expect(await scopedCounts()).toEqual(before);
  });

  // The seeded playset's image paths: the parent location's image and
  // map background, the NPC's image and the lore's image.
  const seededSourcePaths = (seeded: SeededPlayset) => [
    `${seeded.playsetId}/${seeded.parentLocationId}/harbour.png`,
    `${seeded.playsetId}/${seeded.parentLocationId}/harbour-map.png`,
    `${seeded.playsetId}/${seeded.npcId}/miri.png`,
    `${seeded.playsetId}/${seeded.loreId}/vault.png`,
  ];

  it("returns every playset image paired with its world target and lets only the starting GM read them until the copy is recorded complete", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const seeded = await seedPlayset(creator);
    const sourcePaths = seededSourcePaths(seeded);
    for (const path of sourcePaths) {
      await uploadPlaysetImageAsAdmin(path);
    }

    // Before anyone starts from the playset, neither the GM who will
    // start nor an outsider can read its images: only the creator can.
    for (const path of sourcePaths) {
      await expect(canReadPlaysetImage(gm, path)).resolves.toBe(false);
      await expect(canReadPlaysetImage(outsider, path)).resolves.toBe(false);
    }

    await signSingletonInAs(gm);
    const result = trackStart(
      await startFromPlayset({
        playsetId: seeded.playsetId,
        campaignName: "Imaged Harbour",
        campaignType: CampaignType.Guided,
        rulesetId: "classic",
      })
    );

    // The copy returns each seeded image paired with the same filename
    // under the copied item's folder in the new world, map background
    // included.
    const expectedCopies = [
      {
        sourcePath: sourcePaths[0],
        targetPath: `${result.worldId}/${sha256CopyId(result.worldId, "location", seeded.parentLocationId)}/harbour.png`,
      },
      {
        sourcePath: sourcePaths[1],
        targetPath: `${result.worldId}/${sha256CopyId(result.worldId, "location", seeded.parentLocationId)}/harbour-map.png`,
      },
      {
        sourcePath: sourcePaths[2],
        targetPath: `${result.worldId}/${sha256CopyId(result.worldId, "npc", seeded.npcId)}/miri.png`,
      },
      {
        sourcePath: sourcePaths[3],
        targetPath: `${result.worldId}/${sha256CopyId(result.worldId, "lore", seeded.loreId)}/vault.png`,
      },
    ];
    const bySourcePath = (
      a: { sourcePath: string },
      b: { sourcePath: string }
    ) => a.sourcePath.localeCompare(b.sourcePath);
    expect([...result.imageCopies].sort(bySourcePath)).toEqual(
      [...expectedCopies].sort(bySourcePath)
    );

    // Right after starting, the starting GM reads every playset image;
    // a GM who never started from it still reads none.
    for (const path of sourcePaths) {
      await expect(canReadPlaysetImage(gm, path)).resolves.toBe(true);
      await expect(canReadPlaysetImage(outsider, path)).resolves.toBe(false);
    }

    // The start row is the starter's alone to read, recording the
    // playset, campaign, world and starter with no completion yet.
    const { data: ownStarts, error: ownStartsError } = await gm.client
      .from("playset_starts")
      .select("*")
      .eq("id", result.playsetStartId);
    expect(ownStartsError).toBeNull();
    expect(ownStarts ?? []).toEqual([
      expect.objectContaining({
        id: result.playsetStartId,
        playset_id: seeded.playsetId,
        campaign_id: result.campaignId,
        world_id: result.worldId,
        starting_gm_id: gm.userId,
        copy_completed_at: null,
      }),
    ]);
    const { data: outsiderStarts, error: outsiderStartsError } =
      await outsider.client.from("playset_starts").select("*");
    expect(outsiderStartsError).toBeNull();
    expect(outsiderStarts ?? []).toEqual([]);

    // Recording the copy complete ends the starter's read grant.
    await completePlaysetImageCopy({
      playsetStartId: result.playsetStartId,
    });
    for (const path of sourcePaths) {
      await expect(canReadPlaysetImage(gm, path)).resolves.toBe(false);
    }
    const completed = await readAsAdmin(
      cfg,
      "playset_starts",
      "id",
      result.playsetStartId
    );
    expect(completed).toHaveLength(1);
    expect(completed[0].copy_completed_at).not.toBeNull();

    // Recording it again changes nothing.
    await completePlaysetImageCopy({
      playsetStartId: result.playsetStartId,
    });
    const completedAgain = await readAsAdmin(
      cfg,
      "playset_starts",
      "id",
      result.playsetStartId
    );
    expect(completedAgain[0].copy_completed_at).toBe(
      completed[0].copy_completed_at
    );
  });

  it("keeps a creator who started from their own playset reading its images after completion, and refuses anyone else recording it", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const seeded = await seedPlayset(creator);
    const sourcePaths = seededSourcePaths(seeded);
    for (const path of sourcePaths) {
      await uploadPlaysetImageAsAdmin(path);
    }

    await signSingletonInAs(creator);
    const result = trackStart(
      await startFromPlayset({
        playsetId: seeded.playsetId,
        campaignName: "Creator Harbour",
        campaignType: CampaignType.Guided,
      })
    );
    await expect(
      canReadPlaysetImage(creator, sourcePaths[0])
    ).resolves.toBe(true);

    // Another user cannot record someone else's start complete: the
    // attempt fails and the completion time stays empty.
    await signSingletonInAs(outsider);
    await expect(
      completePlaysetImageCopy({
        playsetStartId: result.playsetStartId,
      })
    ).rejects.toThrow(expect.objectContaining({ code: "42501" }));
    const stillIncomplete = await readAsAdmin(
      cfg,
      "playset_starts",
      "id",
      result.playsetStartId
    );
    expect(stillIncomplete).toHaveLength(1);
    expect(stillIncomplete[0].copy_completed_at).toBeNull();

    // The creator records it complete and still reads the images
    // afterwards, through the creator's own policy.
    await signSingletonInAs(creator);
    await completePlaysetImageCopy({
      playsetStartId: result.playsetStartId,
    });
    for (const path of sourcePaths) {
      await expect(canReadPlaysetImage(creator, path)).resolves.toBe(true);
      await expect(canReadPlaysetImage(outsider, path)).resolves.toBe(false);
    }
  });

  it("copies the playset's content filter onto the new campaign and leaves the playset's unchanged (#488)", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const seeded = await seedPlayset(creator);

    // The creator picks a preset and rule lines for the playset
    // (#375) through the same save the playset page makes.
    const filter = {
      presetId: "no-supernatural",
      lines: [
        "!asset:** [sundered_isles.supernatural=true]",
        "oracle_rollable:** [_core.technological=true]",
      ],
    };
    await signSingletonInAs(creator);
    const updated = await updatePlayset({
      playsetId: seeded.playsetId,
      contentFilter: filter,
    });
    expect(updated.content_filter).toEqual(filter);

    // A GM who did not create the playset starts from it on a ruleset
    // that does not offer the preset: the copy still carries the
    // preset id and rule lines onto the campaign's content filter
    // whole (#488) — ignoring an unoffered preset is the rules
    // store's job, not the copy's (decision #396).
    await signSingletonInAs(gm);
    const result = trackStart(
      await startFromPlayset({
        playsetId: seeded.playsetId,
        campaignName: "Filtered Harbour",
        campaignType: CampaignType.Guided,
        rulesetId: "classic",
      })
    );

    const campaigns = await readAsAdmin(
      cfg,
      "campaigns",
      "id",
      result.campaignId
    );
    expect(campaigns).toHaveLength(1);
    expect(campaigns[0].content_filter).toEqual(filter);

    // The playset's own filter is unchanged by the copy.
    const playsets = await readAsAdmin(
      cfg,
      "playsets",
      "id",
      seeded.playsetId
    );
    expect(playsets).toHaveLength(1);
    expect(playsets[0].content_filter).toEqual(filter);
  });

  it("starts a campaign on a user copy of Starforged in the Forge, not the Ironlands (#684)", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const seeded = await seedPlayset(creator);

    // A user copy of Starforged: a rulesets row with a generated id,
    // the source Datasworn package in content (its _id still names
    // starforged), and copied_from pointing at the built-in row
    // (#314). The start function must read the package id, not the
    // catalogue row id, to pick the setting (#524, #684).
    const { data: copyRow, error: copyError } = await adminClient(cfg)
      .from("rulesets")
      .insert({
        name: "Copy of Starforged",
        creator: creator.userId,
        source: "user",
        content: { _id: "starforged", title: "Starforged" },
        settings: {},
        copied_from: "starforged",
      })
      .select("id")
      .single();
    expect(copyError).toBeNull();
    if (!copyRow) throw new Error("ruleset copy returned no row");
    const copiedRulesetId = (copyRow as { id: string }).id;
    // Tracked for cleanup: the afterEach deletes it only after the
    // campaign referencing it is gone, and asserts the delete worked
    // (#987) — deleting it here, unchecked, leaked the row every run.
    copiedRulesetIds.push(copiedRulesetId);

    await signSingletonInAs(gm);
    const result = trackStart(
      await startFromPlayset({
        playsetId: seeded.playsetId,
        campaignName: "Copied Starforged Harbour",
        campaignType: CampaignType.Guided,
        rulesetId: copiedRulesetId,
      })
    );

    const worlds = await readAsAdmin(cfg, "worlds", "id", result.worldId);
    expect(worlds).toHaveLength(1);
    // The world takes the Forge setting from the copied package's
    // Datasworn id, as the app's own world creation does (#524).
    expect(worlds[0].setting_key).toBe("the_forge");

    const campaigns = await readAsAdmin(
      cfg,
      "campaigns",
      "id",
      result.campaignId
    );
    expect(campaigns).toHaveLength(1);
    expect(campaigns[0].ruleset_id).toBe(copiedRulesetId);
  });
});
