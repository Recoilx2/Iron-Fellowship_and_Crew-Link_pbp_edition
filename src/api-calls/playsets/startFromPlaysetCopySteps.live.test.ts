import { createHash } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";

import { CampaignType } from "api-calls/campaign/_campaign.type";
import { encodeNoteContent } from "api-calls/notes/noteContent";
import { createPlaysetLocation } from "api-calls/playsets/createPlaysetLocation";
import { createPlaysetLore } from "api-calls/playsets/createPlaysetLore";
import { createPlaysetNPC } from "api-calls/playsets/createPlaysetNPC";
import { ensurePlaysetLocationNotes } from "api-calls/playsets/ensurePlaysetLocationNotes";
import { createPlaysetPlotStep } from "api-calls/playsets/playsetPlotSteps";
import { createPlaysetRandomTable } from "api-calls/playsets/playsetRandomTables";
import { setPlaysetLocationGMDetails } from "api-calls/playsets/setPlaysetLocationGMDetails";
import { setPlaysetNPCGMDetails } from "api-calls/playsets/setPlaysetNPCGMDetails";
import { startFromPlayset } from "api-calls/playsets/startFromPlayset";
import { updatePlaysetLocation } from "api-calls/playsets/updatePlaysetLocation";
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
  setNoteContentAs,
  shareAdventure,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

// The copy-id derivation (#649), recomputed independently of Postgres:
// the first 128 bits of the SHA-256 of `${world}:${kind}:${oldId}`.
const sha256CopyId = (worldId: string, kind: string, oldId: string) => {
  const hex = createHash("sha256")
    .update(`${worldId}:${kind}:${oldId}`, "utf8")
    .digest("hex")
    .slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

// Names no location of any playset, for the dangling hex-map link.
const DANGLING_ID = "00000000-0000-4000-8000-000000000099";

// Seam under test: each kind's copy step through one start (#799).
// Starting a campaign from a playset runs one copy function per kind
// from the ordered step list, with no behaviour change from the
// former inline blocks: every existing kind's copy lands with its
// deterministic id, its links remapped to the copies (a hex-map id
// naming nothing drops out), plot steps undone, and notes with their
// contents. Each kind is checked on its own playset here; the
// combined start is covered by startFromPlayset.live.test.ts.
describe.skipIf(!config)("starting a campaign copies each kind by its own step", () => {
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

  const encoded = (text: string) =>
    encodeNoteContent(new TextEncoder().encode(text));

  // A fresh playset owned by the creator, signed in as them so the
  // singleton-client item helpers write as the creator. The starting
  // GM is someone else, so the creator shares it first (#828).
  async function seedPlayset(creator: LivePerson, name: string) {
    const playsetId = await insertPlaysetAs(creator, name, playsetIds);
    await shareAdventure(cfg, playsetId);
    await signSingletonInAs(creator);
    return playsetId;
  }

  async function start(gm: LivePerson, playsetId: string, name: string) {
    await signSingletonInAs(gm);
    return trackStart(
      await startFromPlayset({
        playsetId,
        campaignName: name,
        campaignType: CampaignType.Guided,
        rulesetId: "classic",
      })
    );
  }

  it("copies places with GM details and hex maps, dropping a cell id that names nothing", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const playsetId = await seedPlayset(creator, "Places Playset");
    const parent = await createPlaysetLocation({
      playsetId,
      name: "Harbour Town",
      sharedWithPlayers: true,
      imageFilenames: ["harbour.png"],
      mapBackgroundImageFilename: "harbour-map.png",
    });
    const child = await createPlaysetLocation({
      playsetId,
      name: "Lighthouse",
      parentLocationId: parent.id,
      sharedWithPlayers: false,
    });
    await updatePlaysetLocation({
      locationId: parent.id,
      map: {
        "0": {
          "1": { type: "location", locationIds: [child.id, DANGLING_ID] },
        },
      },
    });
    await setPlaysetLocationGMDetails({
      locationId: parent.id,
      descriptor: "A busy harbour",
      trouble: "The tide floods the lower streets",
    });

    const result = await start(gm, playsetId, "Places Campaign");
    const locations = await readAsAdmin(cfg, "world_locations", "world_id", result.worldId);
    expect(locations).toHaveLength(2);
    const parentCopy = locations.find((row) => row.name === "Harbour Town");
    const childCopy = locations.find((row) => row.name === "Lighthouse");
    expect(parentCopy.id).toBe(sha256CopyId(result.worldId, "location", parent.id));
    expect(childCopy.id).toBe(sha256CopyId(result.worldId, "location", child.id));
    expect(childCopy.parent_location_id).toBe(parentCopy.id);
    expect(parentCopy.map["0"]["1"]).toEqual({
      type: "location",
      locationIds: [childCopy.id],
    });
    expect(parentCopy.image_filenames).toEqual(["harbour.png"]);
    expect(parentCopy.map_background_image_filename).toBe("harbour-map.png");
    const details = await readAsAdmin(cfg, "world_location_gm_details", "location_id", parentCopy.id);
    expect(details).toHaveLength(1);
    expect(details[0]).toMatchObject({
      descriptor: "A busy harbour",
      trouble: "The tide floods the lower streets",
    });
  });

  it("copies NPCs with GM details and the last location remapped", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const playsetId = await seedPlayset(creator, "NPCs Playset");
    const place = await createPlaysetLocation({
      playsetId,
      name: "Quay",
      sharedWithPlayers: true,
    });
    const npc = await createPlaysetNPC({
      playsetId,
      name: "Miri",
      voice: "Low and unhurried",
      sharedWithPlayers: false,
      lastLocationId: place.id,
    });
    await setPlaysetNPCGMDetails({
      npcId: npc.id,
      goal: "Keep the harbour lights lit",
      role: "Harbour master",
    });

    const result = await start(gm, playsetId, "NPCs Campaign");
    const npcs = await readAsAdmin(cfg, "world_npcs", "world_id", result.worldId);
    expect(npcs).toHaveLength(1);
    const placeCopyId = sha256CopyId(result.worldId, "location", place.id);
    expect(npcs[0].id).toBe(sha256CopyId(result.worldId, "npc", npc.id));
    expect(npcs[0]).toMatchObject({
      name: "Miri",
      voice: "Low and unhurried",
      last_location_id: placeCopyId,
    });
    const details = await readAsAdmin(cfg, "world_npc_gm_details", "npc_id", npcs[0].id);
    expect(details).toHaveLength(1);
    expect(details[0]).toMatchObject({
      goal: "Keep the harbour lights lit",
      role: "Harbour master",
    });
  });

  it("copies lore with a deterministic id", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const playsetId = await seedPlayset(creator, "Lore Playset");
    const lore = await createPlaysetLore({
      playsetId,
      name: "The Sunken Vault",
      sharedWithPlayers: false,
      tags: ["harbour", "old"],
    });

    const result = await start(gm, playsetId, "Lore Campaign");
    const rows = await readAsAdmin(cfg, "world_lore", "world_id", result.worldId);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(sha256CopyId(result.worldId, "lore", lore.id));
    expect(rows[0]).toMatchObject({
      name: "The Sunken Vault",
      shared_with_players: false,
      tags: ["harbour", "old"],
    });
  });

  it("copies random tables with sharing, die size and rows kept", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const playsetId = await seedPlayset(creator, "Tables Playset");
    const table = await createPlaysetRandomTable({
      playsetId,
      name: "Harbour Weather",
      sharedWithPlayers: true,
      dieSize: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });

    const result = await start(gm, playsetId, "Tables Campaign");
    const rows = await readAsAdmin(cfg, "world_random_tables", "world_id", result.worldId);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(sha256CopyId(result.worldId, "random_table", table.id));
    expect(rows[0]).toMatchObject({
      name: "Harbour Weather",
      shared_with_players: true,
      die_size: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });
  });

  it("copies plot steps in order with every done flag cleared", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const playsetId = await seedPlayset(creator, "Steps Playset");
    const second = await createPlaysetPlotStep({
      playsetId,
      title: "The tide floods",
      summary: "Water takes the lower streets.",
      details: "The lighthouse keeper knows a way up.",
      sortOrder: 20,
    });
    const first = await createPlaysetPlotStep({
      playsetId,
      title: "The bell tolls",
      summary: "Everyone gathers in the square.",
      details: "Miri rings it herself.",
      sortOrder: 10,
      done: true,
    });

    const result = await start(gm, playsetId, "Steps Campaign");
    const rows = await readAsAdmin(cfg, "world_plot_steps", "world_id", result.worldId);
    const inOrder = [...rows].sort((a, b) => a.sort_order - b.sort_order);
    expect(inOrder.map((row) => row.id)).toEqual([
      sha256CopyId(result.worldId, "plot_step", first.id),
      sha256CopyId(result.worldId, "plot_step", second.id),
    ]);
    expect(inOrder.every((row) => row.done === false)).toBe(true);
    expect(inOrder.map((row) => row.details)).toEqual([
      "Miri rings it herself.",
      "The lighthouse keeper knows a way up.",
    ]);
  });

  it("copies notes with their contents and the parent link remapped", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const gm = track(await createPerson(cfg, "starting-gm"));
    const playsetId = await seedPlayset(creator, "Notes Playset");
    const place = await createPlaysetLocation({
      playsetId,
      name: "Harbour Town",
      sharedWithPlayers: true,
    });
    const notes = await ensurePlaysetLocationNotes({
      playsetId,
      locationId: place.id,
    });
    await setNoteContentAs(creator, notes.publicNoteId, encoded("public harbour note"));
    await setNoteContentAs(creator, notes.gmNoteId, encoded("gm harbour note"));

    const result = await start(gm, playsetId, "Notes Campaign");
    const placeCopyId = sha256CopyId(result.worldId, "location", place.id);
    const rows = (await readAsAdmin(cfg, "world_notes", "location_id", placeCopyId)).filter(
      (row) => row.world_id === result.worldId
    );
    expect(rows).toHaveLength(2);
    const bySide = new Map(rows.map((row) => [row.gm_only, row]));
    const pub = bySide.get(false);
    const gmNote = bySide.get(true);
    expect(pub.id).toBe(sha256CopyId(result.worldId, "note", notes.publicNoteId));
    expect(gmNote.id).toBe(sha256CopyId(result.worldId, "note", notes.gmNoteId));
    const pubContent = await readAsAdmin(cfg, "world_note_contents", "note_id", pub.id);
    const gmContent = await readAsAdmin(cfg, "world_note_contents", "note_id", gmNote.id);
    expect(pubContent).toHaveLength(1);
    expect(gmContent).toHaveLength(1);
    expect(pubContent[0].content).toBe(encoded("public harbour note"));
    expect(gmContent[0].content).toBe(encoded("gm harbour note"));
  });
});
