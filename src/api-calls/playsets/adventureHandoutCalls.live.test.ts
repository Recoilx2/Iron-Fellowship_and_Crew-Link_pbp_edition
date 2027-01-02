import { afterEach, describe, expect, it } from "vitest";

import {
  deletePlaysetHandout,
  listPlaysetHandouts,
  savePlaysetHandout,
} from "api-calls/playsets/adventureHandoutCalls";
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

const config = liveStackConfig();

/** Inserts one picture library record as the person; a refusal fails the test. */
async function insertPictureAs(
  person: LivePerson,
  playsetId: string,
  label: string
): Promise<{ id: string; previewName: string }> {
  const digest = sha256Hex(label);
  const previewName = `playsets/${playsetId}/${digest}-preview.jpg`;
  const { data, error } = await person.client
    .from("playset_pictures")
    .insert({
      playset_id: playsetId,
      storage_name: `playsets/${playsetId}/${digest}.png`,
      preview_name: previewName,
      digest,
      original_file_name: "abbot-letter.png",
      package_path: "pictures/abbot-letter.png",
      mime_type: "image/png",
      size_bytes: 12345,
      width: 800,
      height: 600,
      caption: "The abbot's letter",
      tags: ["letter"],
      kind: "handout",
    })
    .select("id")
    .single();
  expect(error).toBeNull();
  if (!data) throw new Error("picture insert returned no row");
  return { id: (data as { id: string }).id, previewName };
}

/** Inserts one handout row as the person; a refusal fails the test. */
async function insertHandoutAs(
  person: LivePerson,
  row: Record<string, unknown>
): Promise<string> {
  const { data, error } = await person.client
    .from("playset_handouts")
    .insert(row)
    .select("id")
    .single();
  expect(error).toBeNull();
  if (!data) throw new Error("handout insert returned no row");
  return (data as { id: string }).id;
}

// Seam under test: the adventure page's handout calls (#841) against
// the stack, through the same signed-in client the page uses -- a
// save writes the creator's handout under the id the form chose and a
// repeat updates that one row rather than adding a copy, the list
// comes back in story order with each handout's picture preview path
// resolved, and only this adventure's handouts appear. Another
// signed-in user lists none and deletes none, leaving the creator's
// row standing. They skip without a stack, like every other live test.
describe.skipIf(!config)("adventure handout calls", () => {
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

  it("saves under the form's id and updates that row on a repeat, lists this adventure's handouts with their picture previews, and refuses another user", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Handout Calls Playset",
      playsetIds
    );
    const otherPlaysetId = await insertPlaysetAs(
      creator,
      "Other Handout Calls Playset",
      playsetIds
    );
    const picture = await insertPictureAs(creator, playsetId, "abbot-letter");
    // A handout of another adventure the read must leave out, and a
    // picture-only handout written straight into the table, which the
    // form cannot make yet: its card still needs the preview path.
    await insertHandoutAs(creator, {
      playset_id: otherPlaysetId,
      title: "Elsewhere letter",
      text: "Not this adventure's.",
    });
    const pictureOnlyId = await insertHandoutAs(creator, {
      playset_id: playsetId,
      title: "The abbot's letter",
      text: "",
      picture_id: picture.id,
      sort_order: 5,
    });

    await signSingletonInAs(creator);
    const handoutId = crypto.randomUUID();
    const saved = await savePlaysetHandout({
      playsetId,
      handoutId,
      input: {
        title: "A letter from the abbot",
        text: "Do not ring the bell.",
        sharedWithPlayers: false,
      },
    });
    expect(saved).toMatchObject({
      id: handoutId,
      playset_id: playsetId,
      title: "A letter from the abbot",
      text: "Do not ring the bell.",
      shared_with_players: false,
      picture_id: null,
    });

    // The same id again updates that handout: the unsent title stays,
    // the text and the flag are the new ones, and no copy appears.
    const resaved = await savePlaysetHandout({
      playsetId,
      handoutId,
      input: {
        text: "Ring the bell at the spring tide.",
        sharedWithPlayers: true,
      },
    });
    expect(resaved).toMatchObject({
      id: handoutId,
      title: "A letter from the abbot",
      text: "Ring the bell at the spring tide.",
      shared_with_players: true,
    });

    const views = await listPlaysetHandouts({ playsetId });
    expect(
      views.map((view) => [view.handout.id, view.handout.title])
    ).toEqual([
      [handoutId, "A letter from the abbot"],
      [pictureOnlyId, "The abbot's letter"],
    ]);
    expect(views[0].picturePreviewPath).toBeUndefined();
    expect(views[1].picturePreviewPath).toBe(picture.previewName);

    // Another signed-in user reads nothing and deletes nothing: the
    // delete reports the handout as not found, and it stands.
    await signSingletonInAs(outsider);
    expect(await listPlaysetHandouts({ playsetId })).toEqual([]);
    await expect(
      deletePlaysetHandout({ playsetId, handoutId })
    ).rejects.toThrow("Playset handout not found");
    const stillThere = await adminClient(cfg)
      .from("playset_handouts")
      .select("id")
      .eq("id", handoutId);
    expect(stillThere.error).toBeNull();
    expect(stillThere.data).toEqual([{ id: handoutId }]);

    // The creator's delete removes the one handout and leaves the
    // other standing.
    await signSingletonInAs(creator);
    await deletePlaysetHandout({ playsetId, handoutId });
    const remaining = await listPlaysetHandouts({ playsetId });
    expect(remaining.map((view) => view.handout.id)).toEqual([pictureOnlyId]);
  });
});
