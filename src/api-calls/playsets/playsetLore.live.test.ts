import { afterEach, describe, expect, it } from "vitest";

import { encodeNoteContent } from "api-calls/notes/noteContent";
import { createPlaysetLore } from "api-calls/playsets/createPlaysetLore";
import { deletePlaysetLore } from "api-calls/playsets/deletePlaysetLore";
import { ensurePlaysetLoreNotes } from "api-calls/playsets/ensurePlaysetLoreNotes";
import { listPlaysetLore } from "api-calls/playsets/listPlaysetLore";
import { updatePlaysetLore } from "api-calls/playsets/updatePlaysetLore";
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

// Seam under test: the playset lore table and its API calls (#365).
// The creator writes and reads lore (name, image filenames, icon,
// sharing flag, tags) and its notes and note contents; another
// signed-in user -- here a GM of a campaign elsewhere -- reads none
// of them. Deleting a lore entry removes its notes and note contents.
describe.skipIf(!config)("playset lore table", () => {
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

  it("lets the creator write and read lore and its notes, and another user read none", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider-gm"));
    // The outsider is a GM of a campaign elsewhere: still not this
    // playset's creator, so none of its content reaches them.
    const campaignId = randomCampaignId();
    campaignIds.push(campaignId);
    await ensureCampaign(cfg, campaignId, "Outsider campaign");
    await grantMembership(cfg, campaignId, outsider.userId, "gm");

    const playsetId = await insertPlaysetAs(creator, "Lore Playset", playsetIds);
    const publicContent = encodeNoteContent(
      new TextEncoder().encode("public note bytes")
    );
    const gmContent = encodeNoteContent(
      new TextEncoder().encode("gm note bytes")
    );

    await signSingletonInAs(creator);
    const lore = await createPlaysetLore({
      playsetId,
      name: "The Sunken Vault",
      imageFilenames: ["vault.png"],
      icon: { type: "symbol", name: "key" },
      sharedWithPlayers: false,
      tags: ["harbour", "old"],
    });
    expect(lore).toMatchObject({
      playset_id: playsetId,
      name: "The Sunken Vault",
      image_filenames: ["vault.png"],
      icon: { type: "symbol", name: "key" },
      shared_with_players: false,
      tags: ["harbour", "old"],
    });

    const renamed = await updatePlaysetLore({
      loreId: lore.id,
      name: "The Sunken Vault Renamed",
      tags: ["harbour"],
      sharedWithPlayers: true,
    });
    expect(renamed).toMatchObject({
      name: "The Sunken Vault Renamed",
      tags: ["harbour"],
      shared_with_players: true,
    });

    const notes = await ensurePlaysetLoreNotes({ playsetId, loreId: lore.id });
    await setNoteContentAs(creator, notes.publicNoteId, publicContent);
    await setNoteContentAs(creator, notes.gmNoteId, gmContent);

    const listed = await listPlaysetLore({ playsetId });
    expect(listed).toHaveLength(1);
    expect(listed[0].lore.name).toBe("The Sunken Vault Renamed");
    expect(listed[0].lore.tags).toEqual(["harbour"]);
    // The API reads saved copies back as decoded Yjs bytes.
    expect(listed[0].publicNote?.content).toEqual(
      new TextEncoder().encode("public note bytes")
    );
    expect(listed[0].gmOnlyNote?.content).toEqual(
      new TextEncoder().encode("gm note bytes")
    );

    // Another signed-in user (a GM elsewhere) reads none of the
    // tables -- every lore row and both notes' contents -- directly or
    // through the API.
    for (const [table, column, value] of [
      ["playset_lore", "id", lore.id],
      ["playset_notes", "lore_id", lore.id],
      ["playset_note_contents", "note_id", notes.publicNoteId],
      ["playset_note_contents", "note_id", notes.gmNoteId],
    ] as const) {
      const { data, error } = await outsider.client
        .from(table)
        .select("*")
        .eq(column, value);
      expect(error).toBeNull();
      expect(data ?? []).toEqual([]);
    }

    // Direct table writes are refused too, not just the API calls. An
    // insert hits the WITH CHECK and errors; an update or delete matches
    // no row under the USING policy, so it lands empty and the row stands.
    const directInsert = await outsider.client.from("playset_lore").insert({
      playset_id: playsetId,
      name: "Outsider Lore Direct",
    });
    expect(directInsert.error?.code).toBe("42501");
    const directUpdate = await outsider.client
      .from("playset_lore")
      .update({ name: "Taken Over Direct" })
      .eq("id", lore.id)
      .select();
    expect(directUpdate.data).toEqual([]);
    await outsider.client.from("playset_lore").delete().eq("id", lore.id);
    expect(await readAsAdmin(cfg, "playset_lore", "id", lore.id)).toHaveLength(1);

    await signSingletonInAs(outsider);
    expect(await listPlaysetLore({ playsetId })).toEqual([]);
    await expect(
      createPlaysetLore({ playsetId, name: "Outsider Lore" })
    ).rejects.toThrow(expect.objectContaining({ code: "42501" }));
    await expect(
      updatePlaysetLore({ loreId: lore.id, name: "Taken Over" })
    ).rejects.toThrow(expect.objectContaining({ code: "PGRST116" }));
    await expect(deletePlaysetLore({ loreId: lore.id })).rejects.toThrow(
      "Playset lore entry not found"
    );
    expect(await readAsAdmin(cfg, "playset_lore", "id", lore.id)).toHaveLength(1);
  });

  it("deleting a lore entry removes its notes and note contents", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(creator, "Lore Playset", playsetIds);

    await signSingletonInAs(creator);
    const lore = await createPlaysetLore({
      playsetId,
      name: "Doomed Lore",
    });
    const notes = await ensurePlaysetLoreNotes({ playsetId, loreId: lore.id });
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

    await deletePlaysetLore({ loreId: lore.id });

    expect(await readAsAdmin(cfg, "playset_lore", "id", lore.id)).toEqual([]);
    expect(await readAsAdmin(cfg, "playset_notes", "lore_id", lore.id)).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_note_contents", "note_id", notes.publicNoteId)
    ).toEqual([]);
    expect(
      await readAsAdmin(cfg, "playset_note_contents", "note_id", notes.gmNoteId)
    ).toEqual([]);
  });

  it("refuses moving a lore entry to another playset and linking a note to another playset's lore", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(creator, "Lore Playset", playsetIds);
    const otherPlaysetId = await insertPlaysetAs(creator, "Other Lore Playset", playsetIds);

    await signSingletonInAs(creator);
    const lore = await createPlaysetLore({
      playsetId,
      name: "Staying Lore",
    });
    const otherLore = await createPlaysetLore({
      playsetId: otherPlaysetId,
      name: "Foreign Lore",
    });

    // A lore entry cannot move to another playset by a direct update.
    const moveAttempt = await creator.client
      .from("playset_lore")
      .update({ playset_id: otherPlaysetId })
      .eq("id", lore.id);
    expect(moveAttempt.error?.code).toBe("23514");
    expect(await readAsAdmin(cfg, "playset_lore", "id", lore.id)).toMatchObject([
      { playset_id: playsetId },
    ]);

    // A note in one playset cannot link to a lore entry of another.
    const noteAttempt = await creator.client.from("playset_notes").insert({
      playset_id: playsetId,
      lore_id: otherLore.id,
      gm_only: false,
    });
    expect(noteAttempt.error?.code).toBe("23514");
  });
});
