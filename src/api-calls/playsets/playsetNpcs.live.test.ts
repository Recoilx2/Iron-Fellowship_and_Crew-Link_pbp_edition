import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import { encodeNoteContent } from "api-calls/notes/noteContent";
import { createPlaysetNPC } from "api-calls/playsets/createPlaysetNPC";
import { createPlaysetLocation } from "api-calls/playsets/createPlaysetLocation";
import { deletePlaysetNPC } from "api-calls/playsets/deletePlaysetNPC";
import { ensurePlaysetNPCNotes } from "api-calls/playsets/ensurePlaysetNPCNotes";
import { listPlaysetNPCs } from "api-calls/playsets/listPlaysetNPCs";
import { setPlaysetNPCGMDetails } from "api-calls/playsets/setPlaysetNPCGMDetails";
import { updatePlaysetNPC } from "api-calls/playsets/updatePlaysetNPC";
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

// The playset NPC API calls read through the data-layer singleton, so
// the live calls below sign that client in as the acting person, as the
// app's signed-in client would.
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

// Seam under test: the playset NPC tables and their API calls (#364).
// The creator writes and reads NPCs (voice included), GM details, notes
// and note contents; another signed-in user -- here a GM of a campaign
// elsewhere -- reads none of them. An NPC's last location may only name
// a location of the same playset, and deleting an NPC removes its GM
// details, notes and note contents.
describe.skipIf(!config)("playset NPCs table", () => {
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
      .insert({ name: "NPCs Playset", creator: person.userId })
      .select("id")
      .single();
    expect(error).toBeNull();
    expect(data).not.toBeNull();
    playsetIds.push(data!.id);
    return data!.id;
  }

  // Note contents arrive through the builder or import (later tickets),
  // which write the saved copy directly at insert time; this stands in
  // for that write as the creator.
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

  it("lets the creator write and read NPCs, GM details and NPC notes, and another user read none", { timeout: 60000 }, async () => {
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
    });
    const npc = await createPlaysetNPC({
      playsetId,
      name: "Miri",
      voice: "Low and unhurried",
      pronouns: "she/her",
      lastLocationId: location.id,
    });
    expect(npc).toMatchObject({
      playset_id: playsetId,
      name: "Miri",
      voice: "Low and unhurried",
      pronouns: "she/her",
      last_location_id: location.id,
    });

    const gmDetails = await setPlaysetNPCGMDetails({
      npcId: npc.id,
      goal: "Keep the harbour lights lit",
      role: "Harbour master",
      descriptor: "Salt-stained coat",
      disposition: "Wary",
      activity: "Patrolling the quay",
      firstLook: "A lantern over one shoulder",
      revealedAspect: "She was once a pirate",
    });
    expect(gmDetails).toMatchObject({
      npc_id: npc.id,
      goal: "Keep the harbour lights lit",
      revealed_aspect: "She was once a pirate",
    });

    const renamed = await updatePlaysetNPC({
      npcId: npc.id,
      name: "Miri Renamed",
      voice: "Bright and clipped",
    });
    expect(renamed).toMatchObject({
      name: "Miri Renamed",
      voice: "Bright and clipped",
    });

    const notes = await ensurePlaysetNPCNotes({ playsetId, npcId: npc.id });
    await setNoteContentAs(creator, notes.publicNoteId, publicContent);
    await setNoteContentAs(creator, notes.gmNoteId, gmContent);

    const listed = await listPlaysetNPCs({ playsetId });
    expect(listed).toHaveLength(1);
    expect(listed[0].npc.name).toBe("Miri Renamed");
    expect(listed[0].npc.voice).toBe("Bright and clipped");
    expect(listed[0].gmDetails?.goal).toBe("Keep the harbour lights lit");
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
      ["playset_npcs", "id", npc.id],
      ["playset_npc_gm_details", "npc_id", npc.id],
      ["playset_notes", "npc_id", npc.id],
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
    expect(await listPlaysetNPCs({ playsetId })).toEqual([]);
    await expect(
      createPlaysetNPC({ playsetId, name: "Outsider NPC" })
    ).rejects.toThrow();
    await expect(
      updatePlaysetNPC({ npcId: npc.id, name: "Taken Over" })
    ).rejects.toThrow();
    await expect(deletePlaysetNPC({ npcId: npc.id })).rejects.toThrow();
    expect(await readAsAdmin("playset_npcs", "id", npc.id)).toHaveLength(1);
  });

  it("refuses a last location from another playset, and deleting an NPC removes its GM details, notes and note contents", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(creator);
    const otherPlaysetId = await insertPlaysetAs(creator);

    await signSingletonInAs(creator);
    const homeLocation = await createPlaysetLocation({
      playsetId,
      name: "Home Location",
    });
    const foreignLocation = await createPlaysetLocation({
      playsetId: otherPlaysetId,
      name: "Foreign Location",
    });
    const npc = await createPlaysetNPC({
      playsetId,
      name: "Wanderer",
      lastLocationId: homeLocation.id,
    });
    expect(npc.last_location_id).toBe(homeLocation.id);

    // A last location from another playset is refused at the database,
    // through the API and through a direct insert alike.
    await expect(
      createPlaysetNPC({
        playsetId,
        name: "Wrong Location",
        lastLocationId: foreignLocation.id,
      })
    ).rejects.toThrow();
    await expect(
      updatePlaysetNPC({
        npcId: npc.id,
        lastLocationId: foreignLocation.id,
      })
    ).rejects.toThrow();
    const directInsert = await creator.client.from("playset_npcs").insert({
      playset_id: playsetId,
      name: "Wrong Location Direct",
      last_location_id: foreignLocation.id,
    });
    expect(directInsert.error).toBeTruthy();

    const notes = await ensurePlaysetNPCNotes({ playsetId, npcId: npc.id });
    await setPlaysetNPCGMDetails({ npcId: npc.id, goal: "Doomed goal" });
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

    await deletePlaysetNPC({ npcId: npc.id });

    expect(await readAsAdmin("playset_npcs", "id", npc.id)).toEqual([]);
    expect(
      await readAsAdmin("playset_npc_gm_details", "npc_id", npc.id)
    ).toEqual([]);
    expect(await readAsAdmin("playset_notes", "npc_id", npc.id)).toEqual([]);
    expect(
      await readAsAdmin("playset_note_contents", "note_id", notes.publicNoteId)
    ).toEqual([]);
    expect(
      await readAsAdmin("playset_note_contents", "note_id", notes.gmNoteId)
    ).toEqual([]);
  });
});
