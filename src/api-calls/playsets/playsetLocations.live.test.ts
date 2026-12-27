import { afterEach, describe, expect, it } from "vitest";

import { encodeNoteContent } from "api-calls/notes/noteContent";
import { createPlaysetLocation } from "api-calls/playsets/createPlaysetLocation";
import { deletePlaysetLocation } from "api-calls/playsets/deletePlaysetLocation";
import { ensurePlaysetLocationNotes } from "api-calls/playsets/ensurePlaysetLocationNotes";
import { listPlaysetLocations } from "api-calls/playsets/listPlaysetLocations";
import { setPlaysetLocationGMDetails } from "api-calls/playsets/setPlaysetLocationGMDetails";
import { updatePlaysetLocation } from "api-calls/playsets/updatePlaysetLocation";
import {
  adminClient,
  createPerson,
  deletePerson,
  ensureCampaign,
  grantMembership,
  liveStackConfig,
  randomCampaignId,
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

const config = liveStackConfig();

// Seam under test: the playset locations tables and their API calls
// (#363). The creator writes and reads locations, GM details, notes and
// note contents; another signed-in user -- here a GM of a campaign
// elsewhere -- reads none of them. A parent location from another
// playset is refused, and deleting a location removes its GM details,
// notes and note contents.
describe.skipIf(!config)("playset locations table", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];
  let campaignIds: string[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
  };

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    if (campaignIds.length > 0) {
      await adminClient(cfg)
        .from("campaigns")
        .delete()
        .in("id", campaignIds);
      campaignIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  it("lets the creator write and read locations, GM details, notes and note contents, and another user read none", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider-gm"));
    // The outsider is a GM of a campaign elsewhere: still not this
    // playset's creator, so none of its content reaches them.
    const campaignId = randomCampaignId();
    campaignIds.push(campaignId);
    await ensureCampaign(cfg, campaignId, "Outsider campaign");
    await grantMembership(cfg, campaignId, outsider.userId, "gm");

    const playsetId = await insertPlaysetAs(creator, "Locations Playset", playsetIds);
    const publicContent = encodeNoteContent(
      new TextEncoder().encode("public note bytes")
    );
    const gmContent = encodeNoteContent(
      new TextEncoder().encode("gm note bytes")
    );

    await signSingletonInAs(creator);
    const location = await createPlaysetLocation({
      playsetId,
      name: "Harbour Town",
      sharedWithPlayers: false,
      mapRows: 4,
      mapCols: 5,
    });
    expect(location).toMatchObject({
      playset_id: playsetId,
      name: "Harbour Town",
      shared_with_players: false,
      map_rows: 4,
      map_cols: 5,
    });

    const gmDetails = await setPlaysetLocationGMDetails({
      locationId: location.id,
      descriptor: "A busy harbour",
      trouble: "The tide floods the lower streets",
      locationFeatures: "Old lighthouse",
      fields: { danger: "low" },
    });
    expect(gmDetails).toMatchObject({
      location_id: location.id,
      descriptor: "A busy harbour",
      trouble: "The tide floods the lower streets",
      location_features: "Old lighthouse",
    });

    const renamed = await updatePlaysetLocation({
      locationId: location.id,
      name: "Harbour Town Renamed",
    });
    expect(renamed.name).toBe("Harbour Town Renamed");

    const notes = await ensurePlaysetLocationNotes({
      playsetId,
      locationId: location.id,
    });
    await setNoteContentAs(creator, notes.publicNoteId, publicContent);
    await setNoteContentAs(creator, notes.gmNoteId, gmContent);

    const listed = await listPlaysetLocations({ playsetId });
    expect(listed).toHaveLength(1);
    expect(listed[0].location.name).toBe("Harbour Town Renamed");
    expect(listed[0].location.shared_with_players).toBe(false);
    expect(listed[0].gmDetails?.descriptor).toBe("A busy harbour");
    // The API reads saved copies back as decoded Yjs bytes.
    expect(listed[0].publicNote?.content).toEqual(
      new TextEncoder().encode("public note bytes")
    );
    expect(listed[0].gmOnlyNote?.content).toEqual(
      new TextEncoder().encode("gm note bytes")
    );

    // Another signed-in user (a GM elsewhere) reads none of the four
    // tables, directly or through the API.
    for (const [table, column, value] of [
      ["playset_locations", "id", location.id],
      ["playset_location_gm_details", "location_id", location.id],
      ["playset_notes", "location_id", location.id],
      ["playset_note_contents", "note_id", notes.publicNoteId],
    ] as const) {
      const { data, error } = await outsider.client
        .from(table)
        .select("*")
        .eq(column, value);
      expect(error).toBeNull();
      expect(data ?? []).toEqual([]);
    }

    await signSingletonInAs(outsider);
    expect(await listPlaysetLocations({ playsetId })).toEqual([]);
    await expect(
      createPlaysetLocation({ playsetId, name: "Outsider Location" })
    ).rejects.toThrow();
    await expect(
      updatePlaysetLocation({ locationId: location.id, name: "Taken Over" })
    ).rejects.toThrow();
    await expect(
      deletePlaysetLocation({ locationId: location.id })
    ).rejects.toThrow();
    expect(await readAsAdmin(cfg, "playset_locations", "id", location.id)).toHaveLength(1);
  });

  it("refuses a parent location from another playset, and deleting a location removes its GM details, notes and note contents", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(creator, "Locations Playset", playsetIds);
    const otherPlaysetId = await insertPlaysetAs(creator, "Locations Playset", playsetIds);

    await signSingletonInAs(creator);
    const parent = await createPlaysetLocation({
      playsetId,
      name: "Parent Location",
    });
    const foreignParent = await createPlaysetLocation({
      playsetId: otherPlaysetId,
      name: "Foreign Parent",
    });
    const child = await createPlaysetLocation({
      playsetId,
      name: "Child Location",
      parentLocationId: parent.id,
    });
    expect(child.parent_location_id).toBe(parent.id);

    // A parent from another playset is refused at the database, through
    // the API and through a direct insert alike.
    await expect(
      createPlaysetLocation({
        playsetId,
        name: "Wrong Parent",
        parentLocationId: foreignParent.id,
      })
    ).rejects.toThrow();
    const directInsert = await creator.client.from("playset_locations").insert({
      playset_id: playsetId,
      name: "Wrong Parent Direct",
      parent_location_id: foreignParent.id,
    });
    expect(directInsert.error).toBeTruthy();

    const notes = await ensurePlaysetLocationNotes({
      playsetId,
      locationId: parent.id,
    });
    await setPlaysetLocationGMDetails({
      locationId: parent.id,
      descriptor: "Doomed details",
    });
    await setNoteContentAs(
      creator,
      notes.publicNoteId,
      encodeNoteContent(new TextEncoder().encode("doomed public"))
    );
    await setNoteContentAs(
      creator,
      notes.gmNoteId,
      encodeNoteContent(new TextEncoder().encode("doomed gm"))
    );

    await deletePlaysetLocation({ locationId: parent.id });

    expect(await readAsAdmin(cfg, "playset_locations", "id", parent.id)).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_location_gm_details", "location_id", parent.id)
    ).toEqual([]);
    expect(await readAsAdmin(cfg, "playset_notes", "location_id", parent.id)).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_note_contents", "note_id", notes.publicNoteId)
    ).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_note_contents", "note_id", notes.gmNoteId)
    ).toEqual([]);
    // The child survives with its parent link cleared.
    const survivors = await readAsAdmin(cfg, "playset_locations", "id", child.id);
    expect(survivors).toHaveLength(1);
    expect(survivors[0].parent_location_id).toBeNull();
  });

  it("refuses moving a location to another playset, as it does for NPCs and lore (#684)", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetAId = await insertPlaysetAs(creator, "Playset A", playsetIds);
    const playsetBId = await insertPlaysetAs(creator, "Playset B", playsetIds);

    await signSingletonInAs(creator);
    const location = await createPlaysetLocation({
      playsetId: playsetAId,
      name: "Harbour Town",
    });
    const notes = await ensurePlaysetLocationNotes({
      playsetId: playsetAId,
      locationId: location.id,
    });

    // A direct database write moving the location to the other playset
    // is refused: its notes carry their own playset_id and would be
    // left pointing at the old playset (#684).
    const move = await creator.client
      .from("playset_locations")
      .update({ playset_id: playsetBId })
      .eq("id", location.id);
    expect(move.error).toBeTruthy();

    // The location and its notes stay in the original playset.
    const locations = await readAsAdmin(cfg, "playset_locations", "id", location.id);
    expect(locations).toHaveLength(1);
    expect(locations[0].playset_id).toBe(playsetAId);
    const noteRows = await readAsAdmin(cfg, "playset_notes", "location_id", location.id);
    expect(noteRows).toHaveLength(2);
    expect(noteRows.every((row) => row.playset_id === playsetAId)).toBe(true);
  });
});
