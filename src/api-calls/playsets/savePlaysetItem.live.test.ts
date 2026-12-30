/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";

import { savePlaysetItem } from "api-calls/playsets/savePlaysetItem";
import { decodeNoteContent } from "api-calls/notes/noteContent";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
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
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

// Saving an adventure item by hand through the client call (#771):
// the singleton client is signed in as the person acting, as in the
// app, and every outcome is read back with the service key. The
// call converts the notes' Markdown to stored note content before
// the creator-only database function writes the item, its GM
// details and its notes in one transaction, under the form-chosen
// id, so saving again with the same id updates rather than copies.
describe.skipIf(!config)("saving a playset item by hand (#771)", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function setUpPeople() {
    const creator = await createPerson(cfg, "creator");
    const other = await createPerson(cfg, "other");
    people.push(creator, other);
    return { creator, other };
  }

  const npcItem = (id: string) => ({
    kind: "npc" as const,
    id,
    sharedWithPlayers: true,
    name: "Miri Tidewalker",
    voice: "Low and quick",
    rank: "formidable" as const,
    gmDetails: {
      goal: "Get the ferry running",
      role: "Harbour pilot",
      descriptor: "Salt-stained coat",
      disposition: "Wary",
      activity: "Patrolling the quay",
      firstLook: "A lantern over one shoulder",
      revealedAspect: "She was once a pirate",
    },
    notes: {
      public: "Ask for **Miri** at the tide gate.",
      gmOnly: "She owes the harbormaster.",
    },
  });

  async function expectRefusal(
    params: Parameters<typeof savePlaysetItem>[0],
    message: RegExp
  ): Promise<void> {
    let caught: unknown;
    try {
      await savePlaysetItem(params);
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeTruthy();
    expect((caught as { message?: unknown }).message).toMatch(message);
  }

  async function noteMarkdown(noteId: string): Promise<string> {
    const contents = await readAsAdmin(cfg, "playset_note_contents", "note_id", noteId);
    expect(contents).toHaveLength(1);
    return yjsUpdateToMarkdown(
      decodeNoteContent(contents[0].content as string)
    );
  }

  it("the creator saves a new NPC with rank, voice, GM details and both notes under the given id, and the same for a place, a lore entry and a random table", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Hand Playset",
      playsetIds
    );
    await signSingletonInAs(creator);

    const npcId = crypto.randomUUID();
    const npcResult = await savePlaysetItem({
      playsetId,
      item: npcItem(npcId),
    });
    expect(npcResult).toEqual({ itemId: npcId, itemKind: "npc" });
    expect(await readAsAdmin(cfg, "playset_npcs", "id", npcId)).toEqual([
      expect.objectContaining({
        id: npcId,
        playset_id: playsetId,
        name: "Miri Tidewalker",
        voice: "Low and quick",
        rank: "formidable",
        shared_with_players: true,
      }),
    ]);
    expect(
      await readAsAdmin(cfg, "playset_npc_gm_details", "npc_id", npcId)
    ).toEqual([
      expect.objectContaining({
        goal: "Get the ferry running",
        role: "Harbour pilot",
        first_look: "A lantern over one shoulder",
        revealed_aspect: "She was once a pirate",
      }),
    ]);
    const npcNotes = await readAsAdmin(cfg, "playset_notes", "npc_id", npcId);
    expect(npcNotes).toHaveLength(2);
    const npcPublic = npcNotes.find((note) => note.gm_only === false) as {
      id: string;
    };
    const npcGm = npcNotes.find((note) => note.gm_only === true) as {
      id: string;
    };
    expect(await noteMarkdown(npcPublic.id)).toBe(
      "Ask for **Miri** at the tide gate."
    );
    expect(await noteMarkdown(npcGm.id)).toBe("She owes the harbormaster.");

    const locationId = crypto.randomUUID();
    const locationResult = await savePlaysetItem({
      playsetId,
      item: {
        kind: "location",
        id: locationId,
        sharedWithPlayers: false,
        name: "The Tide Gate",
        gmDetails: {
          descriptor: "A gate under the harbour wall",
          trouble: "Open only at low tide",
        },
        notes: { public: "Ask at the gatehouse.", gmOnly: "The winch is rusted." },
      },
    });
    expect(locationResult).toEqual({ itemId: locationId, itemKind: "location" });
    expect(await readAsAdmin(cfg, "playset_locations", "id", locationId)).toEqual([
      expect.objectContaining({
        id: locationId,
        playset_id: playsetId,
        name: "The Tide Gate",
        shared_with_players: false,
      }),
    ]);
    expect(
      await readAsAdmin(
        cfg,
        "playset_location_gm_details",
        "location_id",
        locationId
      )
    ).toEqual([
      expect.objectContaining({ descriptor: "A gate under the harbour wall" }),
    ]);
    expect(await readAsAdmin(cfg, "playset_notes", "location_id", locationId)).toHaveLength(2);

    const loreId = crypto.randomUUID();
    const loreResult = await savePlaysetItem({
      playsetId,
      item: {
        kind: "lore",
        id: loreId,
        sharedWithPlayers: true,
        name: "The Salt Tithe",
        notes: { public: "Every harbour pays in salt." },
      },
    });
    expect(loreResult).toEqual({ itemId: loreId, itemKind: "lore" });
    expect(await readAsAdmin(cfg, "playset_lore", "id", loreId)).toEqual([
      expect.objectContaining({
        id: loreId,
        playset_id: playsetId,
        name: "The Salt Tithe",
        shared_with_players: true,
      }),
    ]);
    const loreNotes = await readAsAdmin(cfg, "playset_notes", "lore_id", loreId);
    expect(loreNotes).toHaveLength(2);

    const tableId = crypto.randomUUID();
    const tableResult = await savePlaysetItem({
      playsetId,
      item: {
        kind: "random-table",
        id: tableId,
        sharedWithPlayers: false,
        name: "Harbour weather",
        dieSize: 6,
        rows: [
          { low: 1, high: 3, result: "Calm" },
          { low: 4, high: 6, result: "Storm" },
        ],
      },
    });
    expect(tableResult).toEqual({ itemId: tableId, itemKind: "random-table" });
    expect(await readAsAdmin(cfg, "playset_random_tables", "id", tableId)).toEqual([
      expect.objectContaining({
        id: tableId,
        playset_id: playsetId,
        name: "Harbour weather",
        die_size: 6,
        rows: [
          { low: 1, high: 3, result: "Calm" },
          { low: 4, high: 6, result: "Storm" },
        ],
        shared_with_players: false,
      }),
    ]);
  });

  it("repeating a save with the same id leaves one item, one GM details row and two notes, with the new values", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Hand Playset",
      playsetIds
    );
    await signSingletonInAs(creator);

    const npcId = crypto.randomUUID();
    await savePlaysetItem({ playsetId, item: npcItem(npcId) });
    await savePlaysetItem({
      playsetId,
      item: {
        ...npcItem(npcId),
        name: "Miri Tidewalker, pilot",
        voice: "Quieter now",
        rank: "epic",
        sharedWithPlayers: false,
        gmDetails: { goal: "Leave the harbour" },
        notes: { public: "Renamed.", gmOnly: "Still owing." },
      },
    });

    const npcs = await readAsAdmin(cfg, "playset_npcs", "playset_id", playsetId);
    expect(npcs).toHaveLength(1);
    expect(npcs[0]).toMatchObject({
      id: npcId,
      name: "Miri Tidewalker, pilot",
      voice: "Quieter now",
      rank: "epic",
      shared_with_players: false,
    });
    const gmDetails = await readAsAdmin(
      cfg,
      "playset_npc_gm_details",
      "npc_id",
      npcId
    );
    expect(gmDetails).toHaveLength(1);
    expect(gmDetails[0]).toMatchObject({ goal: "Leave the harbour", role: null });
    const notes = await readAsAdmin(cfg, "playset_notes", "npc_id", npcId);
    expect(notes).toHaveLength(2);
    const publicNote = notes.find((note) => note.gm_only === false) as {
      id: string;
    };
    expect(await noteMarkdown(publicNote.id)).toBe("Renamed.");
  });

  it("a save with a bad part (a random table row with no roll range) writes nothing and returns the checker's refusal", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Hand Playset",
      playsetIds
    );
    await signSingletonInAs(creator);

    const tableId = crypto.randomUUID();
    await expectRefusal(
      {
        playsetId,
        item: {
          kind: "random-table",
          id: tableId,
          sharedWithPlayers: false,
          name: "Broken weather",
          dieSize: 6,
          rows: [{ result: "No range" } as never],
        },
      },
      /low, a high and result text/i
    );
    expect(
      await readAsAdmin(cfg, "playset_random_tables", "playset_id", playsetId)
    ).toEqual([]);
  });

  it("another user's save is refused, and an id from another adventure or of another kind is refused, writing nothing", { timeout: 120000 }, async () => {
    const { creator, other } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Hand Playset",
      playsetIds
    );
    const otherPlaysetId = await insertPlaysetAs(
      creator,
      "Other Hand Playset",
      playsetIds
    );
    await signSingletonInAs(creator);

    const loreId = crypto.randomUUID();
    await savePlaysetItem({
      playsetId: otherPlaysetId,
      item: {
        kind: "lore",
        id: loreId,
        sharedWithPlayers: false,
        name: "Foreign lore",
        notes: { public: "Elsewhere." },
      },
    });
    const inPlaysetLoreId = crypto.randomUUID();
    await savePlaysetItem({
      playsetId,
      item: {
        kind: "lore",
        id: inPlaysetLoreId,
        sharedWithPlayers: false,
        name: "Home lore",
        notes: { public: "Here." },
      },
    });

    // Another adventure's id.
    await expectRefusal(
      {
        playsetId,
        item: {
          kind: "lore",
          id: loreId,
          sharedWithPlayers: false,
          name: "Stolen lore",
          notes: { public: "Not here." },
        },
      },
      /another playset/i
    );

    // An id of another kind in this adventure.
    await expectRefusal(
      { playsetId, item: npcItem(inPlaysetLoreId) },
      /already names/i
    );

    // Another signed-in user.
    await signSingletonInAs(other);
    await expectRefusal(
      { playsetId, item: npcItem(crypto.randomUUID()) },
      /only the playset creator/i
    );

    expect(
      await readAsAdmin(cfg, "playset_npcs", "playset_id", playsetId)
    ).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_lore", "id", loreId)
    ).toEqual([
      expect.objectContaining({ name: "Foreign lore", playset_id: otherPlaysetId }),
    ]);
    expect(
      await readAsAdmin(cfg, "playset_lore", "id", inPlaysetLoreId)
    ).toEqual([
      expect.objectContaining({ name: "Home lore" }),
    ]);
  });

  it("an edit save leaves an existing place's map, map background, pictures and parent place unchanged", { timeout: 120000 }, async () => {
    const { creator } = await setUpPeople();
    const playsetId = await insertPlaysetAs(
      creator,
      "Hand Playset",
      playsetIds
    );
    await signSingletonInAs(creator);

    const parentId = crypto.randomUUID();
    const otherParentId = crypto.randomUUID();
    await savePlaysetItem({
      playsetId,
      item: {
        kind: "location",
        id: parentId,
        sharedWithPlayers: false,
        name: "Harbour Town",
      },
    });
    const locationId = crypto.randomUUID();
    await savePlaysetItem({
      playsetId,
      item: {
        kind: "location",
        id: locationId,
        sharedWithPlayers: false,
        name: "The Tide Gate",
        parentLocationId: parentId,
        gmDetails: { descriptor: "A gate" },
        notes: { public: "Ask at the gatehouse." },
      },
    });
    await savePlaysetItem({
      playsetId,
      item: {
        kind: "location",
        id: otherParentId,
        sharedWithPlayers: false,
        name: "The North Quay",
      },
    });

    // The place gains a map, a background, pictures and (above) a
    // parent, by direct writes as the map and image tools make them.
    const { error: updateError } = await creator.client
      .from("playset_locations")
      .update({
        map: { version: 1, hexes: ["a"] },
        map_background_image_filename: "gate-map.png",
        image_filenames: ["gate.png"],
      })
      .eq("id", locationId);
    if (updateError) throw updateError;

    // The edit save carries a different parent and background; only
    // the carried fields (name, sharing, GM details, notes) change.
    await savePlaysetItem({
      playsetId,
      item: {
        kind: "location",
        id: locationId,
        sharedWithPlayers: true,
        name: "The Tide Gate, renamed",
        parentLocationId: otherParentId,
        mapBackgroundImageFilename: "other-map.png",
        gmDetails: { descriptor: "A renamed gate" },
        notes: { public: "Ask louder.", gmOnly: "Still rusted." },
      },
    });

    expect(await readAsAdmin(cfg, "playset_locations", "id", locationId)).toEqual([
      expect.objectContaining({
        id: locationId,
        name: "The Tide Gate, renamed",
        shared_with_players: true,
        parent_location_id: parentId,
        map: { version: 1, hexes: ["a"] },
        map_background_image_filename: "gate-map.png",
        image_filenames: ["gate.png"],
      }),
    ]);
    const gmDetails = await readAsAdmin(
      cfg,
      "playset_location_gm_details",
      "location_id",
      locationId
    );
    expect(gmDetails).toHaveLength(1);
    expect(gmDetails[0]).toMatchObject({ descriptor: "A renamed gate" });
    expect(
      await readAsAdmin(cfg, "playset_notes", "location_id", locationId)
    ).toHaveLength(2);
  });
});
