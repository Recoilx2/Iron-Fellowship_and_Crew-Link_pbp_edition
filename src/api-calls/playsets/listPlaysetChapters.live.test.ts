import { afterEach, describe, expect, it } from "vitest";

import { listPlaysetChapters } from "api-calls/playsets/listPlaysetChapters";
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
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";

const config = liveStackConfig();

/** Inserts one row as the person; a refusal fails the test. */
async function insertRowAs(
  person: LivePerson,
  table: string,
  row: Record<string, unknown>
): Promise<string> {
  const { data, error } = await person.client
    .from(table)
    .insert(row)
    .select("id")
    .single();
  expect(error).toBeNull();
  if (!data) throw new Error(`${table} insert returned no row`);
  return (data as { id: string }).id;
}

// Seam under test: the Story section's read (#838) against the
// stack, through the signed-in client the page uses -- the creator's
// chapters come back in story order, each with its scenes in story
// order, and only this adventure's: a chapter of another adventure
// never appears. Another signed-in user, whose row-level security
// lets them read no chapter and no scene, reads an empty story rather
// than a failure. They skip without a stack, like every other live
// test.
describe.skipIf(!config)("listPlaysetChapters", () => {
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

  it("reads the creator's chapters with their scenes in story order, only this adventure's, and another user reads none", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Story Playset",
      playsetIds
    );
    const otherPlaysetId = await insertPlaysetAs(
      creator,
      "Other Story Playset",
      playsetIds
    );

    // Chapters and scenes written as the creator, as the chapter and
    // scene tickets will: the second chapter first in the table, the
    // first chapter's scenes seeded out of order, and a chapter of
    // another adventure the read must leave out.
    const secondChapterId = await insertRowAs(
      creator,
      "playset_chapters",
      { playset_id: playsetId, title: "What the Water Keeps", sort_order: 5 }
    );
    const firstChapterId = await insertRowAs(creator, "playset_chapters", {
      playset_id: playsetId,
      title: "Low Tide",
      summary: "**The sea** takes the lower streets.",
      sort_order: 1,
    });
    await insertRowAs(creator, "playset_chapters", {
      playset_id: otherPlaysetId,
      title: "Other adventure chapter",
      sort_order: 0,
    });
    await insertRowAs(creator, "playset_scenes", {
      playset_id: playsetId,
      chapter_id: firstChapterId,
      title: "The Fish-wife's Warning",
      sort_order: 4,
    });
    await insertRowAs(creator, "playset_scenes", {
      playset_id: playsetId,
      chapter_id: firstChapterId,
      title: "The Harbour-master's Offer",
      sort_order: 2,
    });

    await signSingletonInAs(creator);
    const chapters = await listPlaysetChapters({ playsetId });

    expect(
      chapters.map((view) => [
        view.chapter.title,
        view.chapter.summary,
        view.scenes.map((scene) => scene.title),
      ])
    ).toEqual([
      [
        "Low Tide",
        "**The sea** takes the lower streets.",
        ["The Harbour-master's Offer", "The Fish-wife's Warning"],
      ],
      ["What the Water Keeps", "", []],
    ]);
    expect(chapters.map((view) => view.chapter.id)).toEqual([
      firstChapterId,
      secondChapterId,
    ]);

    // Another signed-in user reads no chapter and no scene: the
    // read comes back empty, not failed.
    await signSingletonInAs(outsider);
    expect(await listPlaysetChapters({ playsetId })).toEqual([]);
  });
});
