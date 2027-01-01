import { afterEach, describe, expect, it } from "vitest";

import { createPlayset } from "api-calls/playsets/createPlayset";
import { listPlaysets } from "api-calls/playsets/listPlaysets";
import { updatePlayset } from "api-calls/playsets/updatePlayset";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  personClient,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  shareAdventure,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

// Seam under test: the playsets table and its API calls (#389). A creator
// inserts (through createPlayset), updates and deletes their playset;
// another signed-in user reads it but cannot update or delete it; a
// signed-out caller reads and writes nothing.
describe.skipIf(!config)("playsets table", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let rowIds: string[] = [];

  const track = (person: LivePerson) => {
    people.push(person);
    return person;
  };

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    if (rowIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", rowIds);
      rowIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function readRowAsAdmin(id: string) {
    const { data, error } = await adminClient(cfg)
      .from("playsets")
      .select("id,name,creator,description,introduction,content_filter")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    return data;
  }

  it("creates a playset for its creator and lists it for every signed-in user", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const reader = track(await createPerson(cfg, "reader"));

    await signSingletonInAs(creator);
    const row = await createPlayset({ name: "My Playset" });
    rowIds.push(row.id);
    // A new adventure is private to its creator (#828), so the
    // creator shares it before another signed-in user reads it.
    await shareAdventure(cfg, row.id);

    expect(typeof row.id).toBe("string");
    expect(row.id.length).toBeGreaterThan(0);
    expect(row).toMatchObject({
      name: "My Playset",
      creator: creator.userId,
      description: "",
      introduction: "",
    });

    await signSingletonInAs(reader);
    const listed = await listPlaysets();
    expect(listed).toContainEqual(
      expect.objectContaining({
        id: row.id,
        name: "My Playset",
        creator: creator.userId,
      })
    );
  });

  it("lets only the creator update or delete a playset", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));

    const { data: inserted, error: insertError } = await creator.client
      .from("playsets")
      .insert({ name: "My Playset", creator: creator.userId })
      .select()
      .single();
    expect(insertError).toBeNull();
    rowIds.push(inserted.id);
    // Shared, so the other user's refused write below proves the
    // write rule rather than the row being invisible (#828).
    await shareAdventure(cfg, inserted.id);

    // Another signed-in user changes nothing.
    const outsiderUpdate = await outsider.client
      .from("playsets")
      .update({ name: "Taken Over" })
      .eq("id", inserted.id)
      .select();
    expect(outsiderUpdate.data).toEqual([]);
    expect(await readRowAsAdmin(inserted.id)).toMatchObject({
      name: "My Playset",
      creator: creator.userId,
    });

    // The creator cannot hand the playset to another creator.
    const creatorChange = await creator.client
      .from("playsets")
      .update({ creator: outsider.userId })
      .eq("id", inserted.id);
    expect(creatorChange.error).toBeTruthy();

    // The creator's own update lands, and only the creator deletes.
    const ownUpdate = await creator.client
      .from("playsets")
      .update({ name: "Renamed Playset" })
      .eq("id", inserted.id)
      .select()
      .single();
    expect(ownUpdate.error).toBeNull();
    expect(ownUpdate.data).toMatchObject({ name: "Renamed Playset" });

    await outsider.client.from("playsets").delete().eq("id", inserted.id);
    expect(await readRowAsAdmin(inserted.id)).not.toBeNull();

    await creator.client.from("playsets").delete().eq("id", inserted.id);
    expect(await readRowAsAdmin(inserted.id)).toBeNull();
    rowIds = rowIds.filter((id) => id !== inserted.id);
  });

  it("lets only the creator change the introduction", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));

    const { data: inserted, error: insertError } = await creator.client
      .from("playsets")
      .insert({
        name: "Introduced Playset",
        creator: creator.userId,
        introduction: "Original opening.",
      })
      .select()
      .single();
    expect(insertError).toBeNull();
    rowIds.push(inserted.id);
    // Shared, so the other user's refused write below proves the
    // write rule rather than the row being invisible (#828).
    await shareAdventure(cfg, inserted.id);

    // Another signed-in user cannot change the introduction, directly
    // or through the playsets API call the page uses.
    const outsiderUpdate = await outsider.client
      .from("playsets")
      .update({ introduction: "Taken-over opening." })
      .eq("id", inserted.id)
      .select();
    expect(outsiderUpdate.data).toEqual([]);

    await signSingletonInAs(outsider);
    await expect(
      updatePlayset({
        playsetId: inserted.id,
        introduction: "Taken-over opening.",
      })
    ).rejects.toThrow(
      expect.objectContaining({ code: "PGRST116" })
    );
    expect(await readRowAsAdmin(inserted.id)).toMatchObject({
      introduction: "Original opening.",
    });

    // The creator's own introduction change lands through the API call.
    await signSingletonInAs(creator);
    const updated = await updatePlayset({
      playsetId: inserted.id,
      introduction: "A new opening.",
    });
    expect(updated.introduction).toBe("A new opening.");
    expect(await readRowAsAdmin(inserted.id)).toMatchObject({
      introduction: "A new opening.",
    });
  });

  it("lets only the creator save the content filter, and every signed-in user reads it", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const reader = track(await createPerson(cfg, "reader"));

    const { data: inserted, error: insertError } = await creator.client
      .from("playsets")
      .insert({ name: "Filtered Playset", creator: creator.userId })
      .select()
      .single();
    expect(insertError).toBeNull();
    rowIds.push(inserted.id);
    expect(await readRowAsAdmin(inserted.id)).toMatchObject({
      content_filter: {},
    });
    // A new adventure is private to its creator (#828), so the
    // creator shares it before another signed-in user reads it.
    await shareAdventure(cfg, inserted.id);

    const filter = {
      presetId: "no-supernatural",
      lines: [
        "!asset:** [sundered_isles.supernatural=true]",
        "oracle_rollable:** [_core.technological=true]",
      ],
    };

    // Another signed-in user reads no filter yet and cannot set one,
    // directly or through the playsets API call the page uses.
    const readerRead = await reader.client
      .from("playsets")
      .select("id,content_filter")
      .eq("id", inserted.id)
      .maybeSingle();
    expect(readerRead.data).toMatchObject({ content_filter: {} });

    const readerUpdate = await reader.client
      .from("playsets")
      .update({ content_filter: filter })
      .eq("id", inserted.id)
      .select();
    expect(readerUpdate.data).toEqual([]);

    await signSingletonInAs(reader);
    await expect(
      updatePlayset({ playsetId: inserted.id, contentFilter: filter })
    ).rejects.toThrow(
      expect.objectContaining({ code: "PGRST116" })
    );
    expect(await readRowAsAdmin(inserted.id)).toMatchObject({
      content_filter: {},
    });

    // The creator's save lands through the API call, and another
    // signed-in user then reads the preset id and rule lines back.
    await signSingletonInAs(creator);
    const updated = await updatePlayset({
      playsetId: inserted.id,
      contentFilter: filter,
    });
    expect(updated.content_filter).toEqual(filter);
    expect(await readRowAsAdmin(inserted.id)).toMatchObject({
      content_filter: filter,
    });

    const readerReadAfter = await reader.client
      .from("playsets")
      .select("content_filter")
      .eq("id", inserted.id)
      .maybeSingle();
    expect(readerReadAfter.data?.content_filter).toEqual(filter);
  });

  it("refuses a signed-out caller and a row naming another creator", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));

    const { data: inserted, error: insertError } = await creator.client
      .from("playsets")
      .insert({ name: "My Playset", creator: creator.userId })
      .select()
      .single();
    expect(insertError).toBeNull();
    rowIds.push(inserted.id);

    // Signed out, nothing is readable: no row comes back, whether the
    // read is refused or simply returns none.
    const anon = personClient(cfg);
    const anonRead = await anon
      .from("playsets")
      .select("id,name,creator")
      .eq("id", inserted.id);
    expect(anonRead.data ?? []).toEqual([]);

    // Nor can a signed-out caller change or remove the row.
    await anon
      .from("playsets")
      .update({ name: "Anon Takeover" })
      .eq("id", inserted.id);
    await anon.from("playsets").delete().eq("id", inserted.id);
    expect(await readRowAsAdmin(inserted.id)).toMatchObject({
      name: "My Playset",
      creator: creator.userId,
    });

    const anonInsert = await anon
      .from("playsets")
      .insert({ name: "Sneaky Playset", creator: creator.userId });
    expect(anonInsert.error).toBeTruthy();

    // A signed-in user cannot create a playset naming another creator.
    const wrongCreator = await creator.client.from("playsets").insert({
      name: "Sneaky Playset",
      creator: outsider.userId,
    });
    expect(wrongCreator.error).toBeTruthy();

    const { data } = await adminClient(cfg)
      .from("playsets")
      .select("id")
      .eq("name", "Sneaky Playset");
    expect(data).toEqual([]);
  });
});
