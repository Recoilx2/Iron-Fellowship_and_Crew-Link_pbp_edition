import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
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

const config = liveStackConfig();

// The playset locations API calls read through the data-layer singleton,
// so the live calls below sign that client in as the acting person, as
// the app's signed-in client would.
async function signSingletonInAs(person: LivePerson): Promise<void> {
  const { error } = await getSupabaseClient().auth.signInWithPassword({
    email: person.email,
    password: person.password,
  });
  if (error) throw error;
}

async function signSingletonOut(): Promise<void> {
  await getSupabaseClient().auth.signOut();
}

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

  async function insertPlaysetAs(person: LivePerson): Promise<string> {
    const { data, error } = await person.client
      .from("playsets")
      .insert({ name: "Locations Playset", creator: person.userId })
      .select("id")
      .single();
    expect(error).toBeNull();
    expect(data).not.toBeNull();
    playsetIds.push(data!.id);
    return data!.id;
  }

  // Note contents arrive through the builder or import (later
  // tickets), which write the saved copy directly at insert time;
  // this stands in for that write as the creator.
  async function setNoteContentAs(
    person: LivePerson,
    noteId: string,
    content: string
  ): Promise<void> {
    const { error } = await person.client
      .from("playset_note_contents")
      .upsert({ note_id: noteId, content }, { onConflict: "note_id" });
    expect(error).toBeNull();
  }

  async function readAsAdmin(table: string, column: string, value: string) {
    const { data } = await adminClient(cfg)
      .from(table)
      .select("*")
      .eq(column, value);
    return data ?? [];
  }

  it("lets the creator write and read locations, GM details, notes and note contents, and another user read none", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider-gm"));
    // The outsider is a GM of a campaign elsewhere: still not this
    // playset's creator, so none of its content reaches them.
    const campaignId = randomCampaignId();
    campaignIds.push(campaignId);
    await ensureCampaign(cfg, campaignId, "Outsider campaign");
    await grantMembership(cfg, campaignId, outsider.userId, "gm");

    const playsetId = await insertPlaysetAs(creator);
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
    expect(await readAsAdmin("playset_locations", "id", location.id)).toHaveLength(1);
  });

  it("refuses a parent location from another playset, and deleting a location removes its GM details, notes and note contents", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(creator);
    const otherPlaysetId = await insertPlaysetAs(creator);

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

    expect(await readAsAdmin("playset_locations", "id", parent.id)).toEqual([]);
    expect(
      await readAsAdmin("playset_location_gm_details", "location_id", parent.id)
    ).toEqual([]);
    expect(await readAsAdmin("playset_notes", "location_id", parent.id)).toEqual([]);
    expect(
      await readAsAdmin("playset_note_contents", "note_id", notes.publicNoteId)
    ).toEqual([]);
    expect(
      await readAsAdmin("playset_note_contents", "note_id", notes.gmNoteId)
    ).toEqual([]);
    // The child survives with its parent link cleared.
    const survivors = await readAsAdmin("playset_locations", "id", child.id);
    expect(survivors).toHaveLength(1);
    expect(survivors[0].parent_location_id).toBeNull();
  });
});
