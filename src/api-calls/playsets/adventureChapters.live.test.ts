import { afterEach, describe, expect, it } from "vitest";

import {
  deleteAdventureChapter,
  reorderAdventureChapters,
  saveAdventureChapter,
} from "api-calls/playsets/adventureChapters";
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

interface ChapterRow {
  id: string;
  title: string;
  summary: string;
  sort_order: number;
}

// Seam under test: the chapter writes (#884) against the stack,
// through the signed-in client the Story section saves with -- a save
// inserts the chapter under the id the form chose, a second save
// under that id updates it instead of adding a copy, the reorder
// writes the whole new story order, deleting a chapter takes its
// scenes with it, and another signed-in user's save is refused and
// writes nothing. They skip without a stack, like every other live
// test.
describe.skipIf(!config)("adventure chapter writes", () => {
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

  /** The adventure's chapters as stored, in story order. */
  async function storedChapters(playsetId: string): Promise<ChapterRow[]> {
    const { data, error } = await adminClient(cfg)
      .from("playset_chapters")
      .select("id,title,summary,sort_order")
      .eq("playset_id", playsetId)
      .order("sort_order", { ascending: true });
    expect(error).toBeNull();
    return (data ?? []) as ChapterRow[];
  }

  it("saves a chapter under the id the form chose, updates it on a repeat save, reorders the story and deletes it with its scenes", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Chapter Writes Playset",
      playsetIds
    );

    await signSingletonInAs(creator);

    // The first save inserts the chapter under the chosen id.
    const arrivalId = crypto.randomUUID();
    await saveAdventureChapter({
      playsetId,
      chapterId: arrivalId,
      title: "Arrival",
      summary: "**Wading** ashore.",
      sortOrder: 1,
    });
    expect(await storedChapters(playsetId)).toEqual([
      {
        id: arrivalId,
        title: "Arrival",
        summary: "**Wading** ashore.",
        sort_order: 1,
      },
    ]);

    // A repeat save under the same id updates that one chapter.
    await saveAdventureChapter({
      playsetId,
      chapterId: arrivalId,
      title: "Arrival",
      summary: "Wading ashore at dawn.",
      sortOrder: 1,
    });
    expect(await storedChapters(playsetId)).toEqual([
      {
        id: arrivalId,
        title: "Arrival",
        summary: "Wading ashore at dawn.",
        sort_order: 1,
      },
    ]);

    // A second chapter, then the whole new order in one write.
    const keepsId = crypto.randomUUID();
    await saveAdventureChapter({
      playsetId,
      chapterId: keepsId,
      title: "What the Water Keeps",
      summary: "",
      sortOrder: 2,
    });
    await reorderAdventureChapters({
      playsetId,
      chapterIds: [keepsId, arrivalId],
    });
    expect(
      (await storedChapters(playsetId)).map((row) => [row.title, row.sort_order])
    ).toEqual([
      ["What the Water Keeps", 0],
      ["Arrival", 1],
    ]);

    // Deleting the chapter takes its scene with it.
    const scene = await adminClient(cfg).from("playset_scenes").insert({
      playset_id: playsetId,
      chapter_id: arrivalId,
      title: "The tide floods",
      sort_order: 0,
    });
    expect(scene.error).toBeNull();

    await deleteAdventureChapter({ playsetId, chapterId: arrivalId });
    expect((await storedChapters(playsetId)).map((row) => row.title)).toEqual([
      "What the Water Keeps",
    ]);
    const scenesLeft = await adminClient(cfg)
      .from("playset_scenes")
      .select("id")
      .eq("chapter_id", arrivalId);
    expect(scenesLeft.error).toBeNull();
    expect(scenesLeft.data).toEqual([]);
  });

  it("refuses another signed-in user's save, writing nothing", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Chapter Refusal Playset",
      playsetIds
    );

    await signSingletonInAs(outsider);
    await expect(
      saveAdventureChapter({
        playsetId,
        chapterId: crypto.randomUUID(),
        title: "Smuggled chapter",
        summary: "",
        sortOrder: 0,
      })
    ).rejects.toBeTruthy();

    expect(await storedChapters(playsetId)).toEqual([]);
  });
});
