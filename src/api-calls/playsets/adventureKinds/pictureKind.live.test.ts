import { afterEach, describe, expect, it } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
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
  pictureKindDefinition,
  readPlaysetPictureRow,
} from "api-calls/playsets/adventureKinds/pictureKind";

const config = liveStackConfig();

// Seam under test: the picture kind's definition (#822) against the
// stack -- reading one playset_pictures row through the definition's
// own column list and row reader, the way every caller of the one
// definition that names a picture reads it. A column list naming a
// column the table does not have fails the whole read with an error
// instead of a row (#1371), and the row reader refuses a row for it.
// It skips without a stack, like every other live test.
describe.skipIf(!config)("the picture kind's definition (#822)", () => {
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

  it("reads one picture row through the definition's column list and row reader", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Picture Kind Playset",
      playsetIds
    );
    const digest = sha256Hex("saltmere-harbour");
    const inserted = await creator.client
      .from(pictureKindDefinition.table)
      .insert({
        playset_id: playsetId,
        storage_name: `playsets/${playsetId}/${digest}.jpg`,
        preview_name: `playsets/${playsetId}/${digest}-preview.jpg`,
        digest,
        original_file_name: "saltmere-harbour.jpg",
        package_path: "pictures/saltmere-harbour.jpg",
        mime_type: "image/jpeg",
        size_bytes: 184320,
        width: 1600,
        height: 900,
        caption: "The harbour at dusk",
        tags: ["harbour", "dusk"],
        kind: "map",
      })
      .select("id")
      .single();
    expect(inserted.error).toBeNull();
    if (!inserted.data) throw new Error("picture insert returned no row");
    const pictureId = (inserted.data as { id: string }).id;

    await signSingletonInAs(creator);
    const read = await getSupabaseClient()
      .from(pictureKindDefinition.table)
      .select(pictureKindDefinition.columns)
      .eq("id", pictureId)
      .single();
    expect(read.error).toBeNull();
    const row = readPlaysetPictureRow(read.data);
    expect(row).toMatchObject({
      id: pictureId,
      playset_id: playsetId,
      storage_name: `playsets/${playsetId}/${digest}.jpg`,
      preview_name: `playsets/${playsetId}/${digest}-preview.jpg`,
      digest,
      original_file_name: "saltmere-harbour.jpg",
      package_path: "pictures/saltmere-harbour.jpg",
      mime_type: "image/jpeg",
      size_bytes: 184320,
      width: 1600,
      height: 900,
      caption: "The harbour at dusk",
      tags: ["harbour", "dusk"],
      kind: "map",
      shared_with_players: false,
      created_at: expect.any(String),
    });

    // Another signed-in person reads no picture of this adventure, and
    // the same column list still answers without an error.
    await signSingletonInAs(outsider);
    const outsiderRead = await getSupabaseClient()
      .from(pictureKindDefinition.table)
      .select(pictureKindDefinition.columns)
      .eq("id", pictureId);
    expect(outsiderRead.error).toBeNull();
    expect(outsiderRead.data).toEqual([]);
  });
});
