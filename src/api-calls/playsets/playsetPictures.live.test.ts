import { afterEach, describe, expect, it } from "vitest";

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
  sha256Hex,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";
import {
  countPlaysetPictures,
  deletePlaysetPicture,
  listPlaysetPictures,
  loadPicturePreview,
  updatePlaysetPicture,
} from "./playsetPictures";
import type { PlaysetPictureTableRow } from "./adventureKinds/pictureKind";

const config = liveStackConfig();

// Seam under test: the adventure picture library's calls (#843)
// through the data API as signed-in people -- the queries the grid
// makes (newest first, a word prefix over the generated full-text
// column, the kind filter, the library's size), the save the form
// makes, the bytes the grid and form load with the viewer's own token,
// and the delete that takes the record and then its stored file, with
// the handout's refusal naming it. They skip without a stack, like
// every other live test.
describe.skipIf(!config)("the adventure picture library's calls", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];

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
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  /** One picture record in the adventure's folder, named by its digest. */
  async function insertPicture(
    creator: LivePerson,
    playsetId: string,
    label: string,
    overrides: Record<string, unknown> = {}
  ): Promise<string> {
    const digest = sha256Hex(label);
    const { data, error } = await creator.client
      .from("playset_pictures")
      .insert({
        playset_id: playsetId,
        storage_name: `playsets/${playsetId}/${digest}.png`,
        preview_name: `playsets/${playsetId}/${digest}-preview.jpg`,
        digest,
        original_file_name: `${label}.png`,
        mime_type: "image/png",
        size_bytes: 1024,
        caption: "Saltmere harbour at dawn",
        tags: ["harbour"],
        kind: "map",
        ...overrides,
      })
      .select("id")
      .single();
    if (error || !data) {
      throw error ?? new Error(`could not insert the picture ${label}`);
    }
    return data.id;
  }

  const ids = (pictures: PlaysetPictureTableRow[]) =>
    pictures.map((picture) => picture.id);

  it("lists the library newest first, searches by a word prefix and filters by kind", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(creator, "Picture Calls", playsetIds);
    const harbourId = await insertPicture(creator, playsetId, "harbour", {
      caption: "Saltmere harbour at dawn",
      tags: ["harbour", "lighthouse"],
      original_file_name: "saltmere-harbour.png",
      kind: "map",
    });
    const anselmId = await insertPicture(creator, playsetId, "anselm", {
      caption: "Brother Anselm, keeper of the ledger",
      tags: ["anselm"],
      original_file_name: "brother-anselm.png",
      kind: "portrait",
    });
    const eelsId = await insertPicture(creator, playsetId, "eels", {
      caption: "The eel market at dusk",
      tags: ["market"],
      original_file_name: "eel-market.png",
      kind: "other",
    });

    await signSingletonInAs(creator);

    // Newest first: every picture comes back, in the column's order.
    const all = await listPlaysetPictures({ playsetId });
    expect([...ids(all)].sort()).toEqual(
      [eelsId, anselmId, harbourId].sort()
    );
    const createdAt = all.map((picture) => picture.created_at);
    expect([...createdAt].sort().reverse()).toEqual(createdAt);
    await expect(countPlaysetPictures({ playsetId })).resolves.toBe(3);

    // A word prefix finds the caption's word, a tag's and a file name's.
    expect(ids(await listPlaysetPictures({ playsetId, search: "harb" }))).toEqual([
      harbourId,
    ]);
    expect(
      ids(await listPlaysetPictures({ playsetId, search: "light" }))
    ).toEqual([harbourId]);
    expect(ids(await listPlaysetPictures({ playsetId, search: "anse" }))).toEqual(
      [anselmId]
    );

    // The kind chip narrows the same read.
    expect(ids(await listPlaysetPictures({ playsetId, kind: "map" }))).toEqual([
      harbourId,
    ]);
    expect(
      ids(await listPlaysetPictures({ playsetId, kind: "portrait" }))
    ).toEqual([anselmId]);
  });

  it("saves the form's fields onto the record and loads its preview with the viewer's own token", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(creator, "Picture Save", playsetIds);
    const pictureId = await insertPicture(creator, playsetId, "saved");
    await signSingletonInAs(creator);

    const saved = await updatePlaysetPicture({
      pictureId,
      caption: "Saltmere harbour at dawn",
      tags: ["harbour", "tide"],
      kind: "scene",
      revealed: true,
    });
    expect(saved).toMatchObject({
      caption: "Saltmere harbour at dawn",
      tags: ["harbour", "tide"],
      kind: "scene",
      shared_with_players: true,
    });

    // The read the grid makes sees the saved facts.
    const [reread] = await listPlaysetPictures({ playsetId });
    expect(reread).toMatchObject({
      id: pictureId,
      kind: "scene",
      shared_with_players: true,
    });

    // The preview is read with the caller's own token; a file that was
    // never uploaded is refused, which is the bucket answering, not a
    // signed URL handing out access.
    const preview = await loadPicturePreview(reread).then(
      (url) => {
        URL.revokeObjectURL(url);
        return "loaded";
      },
      () => "refused"
    );
    expect(preview).toBe("refused");
  });

  it("refuses to delete a picture that is all a handout holds, naming the handout", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(creator, "Picture Handout", playsetIds);
    const pictureId = await insertPicture(creator, playsetId, "handout-only");
    const handout = await creator.client
      .from("playset_handouts")
      .insert({
        playset_id: playsetId,
        title: "Wanted: the bell thief",
        text: "",
        picture_id: pictureId,
      })
      .select("id")
      .single();
    expect(handout.error).toBeNull();

    await signSingletonInAs(creator);

    const [picture] = await listPlaysetPictures({ playsetId });
    await expect(deletePlaysetPicture({ picture })).rejects.toThrow(
      "Wanted: the bell thief"
    );
    // Nothing was deleted.
    expect(ids(await listPlaysetPictures({ playsetId }))).toEqual([pictureId]);
  });

  it("deletes the record and then its stored file and preview", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(creator, "Picture Delete", playsetIds);
    await insertPicture(creator, playsetId, "deletable");
    await signSingletonInAs(creator);
    const [picture] = await listPlaysetPictures({ playsetId });

    // The bytes go to the bucket as the creator's upload would.
    const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
    for (const path of [picture.storage_name, picture.preview_name!]) {
      const uploaded = await creator.client.storage
        .from("picture-library")
        .upload(path, new Blob([bytes], { type: "image/png" }), {
          contentType: "image/png",
        });
      expect(uploaded.error).toBeNull();
    }

    await deletePlaysetPicture({ picture });

    expect(ids(await listPlaysetPictures({ playsetId }))).toEqual([]);
    for (const path of [picture.storage_name, picture.preview_name!]) {
      const read = await creator.client.storage
        .from("picture-library")
        .download(path);
      expect(read.error).not.toBeNull();
    }
  });

  it("shows another signed-in person nothing of the library", { timeout: 120000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const stranger = track(await createPerson(cfg, "stranger"));
    const playsetId = await insertPlaysetAs(creator, "Picture Private", playsetIds);
    await insertPicture(creator, playsetId, "private");

    await signSingletonInAs(stranger);

    expect(await listPlaysetPictures({ playsetId })).toEqual([]);
    await expect(countPlaysetPictures({ playsetId })).resolves.toBe(0);
  });
});
