import { afterEach, describe, expect, it } from "vitest";

import {
  addAdventureChapter,
  deleteAdventureChapter,
  reorderAdventureChapters,
  saveAdventureChapter,
} from "api-calls/playsets/adventureChapters";
import { chapterKindDefinition } from "api-calls/playsets/adventureKinds/chapterKind";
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
import { ChangedElsewhereError, EditedElsewhereError } from "functions/concurrentEdits";

const config = liveStackConfig();

interface ChapterRow {
  id: string;
  title: string;
  summary: string;
  sort_order: number;
}

// Seam under test: the chapter writes (#884, concurrent writes fixed
// with #839) against the stack, through the signed-in client the Story
// section saves with -- adding a chapter puts it after the adventure's
// last one under the id the form chose, a retry under that id updates
// it instead of adding a copy, an edit writes the title and summary
// alone, the reorder writes the whole new story order, deleting a
// chapter takes its scenes with it -- and the concurrent cases the
// review named, where the "other tab" is the same creator's own second
// client: two chapters added at once take different positions, an edit
// after someone else's reorder keeps their order, a stale reorder after
// a delete refuses without putting the chapter back, an edit of a
// deleted chapter fails without re-creating it, and another signed-in
// user's save, reorder and delete are refused. They skip without a
// stack, like every other live test.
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

  it("adds a chapter under the id the form chose, updates it on a repeat add, reorders the story and deletes it with its scenes", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Chapter Writes Playset",
      playsetIds
    );

    await signSingletonInAs(creator);

    // The first add puts the chapter after the adventure's last one --
    // there is none, so place 0 -- under the chosen id.
    const arrivalId = crypto.randomUUID();
    await addAdventureChapter({
      playsetId,
      chapterId: arrivalId,
      title: "Arrival",
      summary: "**Wading** ashore.",
    });
    expect(await storedChapters(playsetId)).toEqual([
      {
        id: arrivalId,
        title: "Arrival",
        summary: "**Wading** ashore.",
        sort_order: 0,
      },
    ]);

    // A repeat add under the same id -- a retry after a lost reply --
    // updates that chapter instead of adding a copy.
    await addAdventureChapter({
      playsetId,
      chapterId: arrivalId,
      title: "Arrival",
      summary: "Wading ashore at dawn.",
    });
    expect(await storedChapters(playsetId)).toEqual([
      {
        id: arrivalId,
        title: "Arrival",
        summary: "Wading ashore at dawn.",
        sort_order: 0,
      },
    ]);

    // A second chapter lands after it, then the whole new order in one
    // write.
    const keepsId = crypto.randomUUID();
    await addAdventureChapter({
      playsetId,
      chapterId: keepsId,
      title: "What the Water Keeps",
      summary: "",
    });
    expect(
      (await storedChapters(playsetId)).map((row) => row.sort_order)
    ).toEqual([0, 1]);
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

    // An edit writes the title and summary alone: the place the
    // reorder gave the chapter stays.
    await saveAdventureChapter({
      playsetId,
      chapterId: arrivalId,
      title: "Arrival",
      summary: "Wading ashore, slowly.",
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

  it("gives two chapters added to one adventure at once different positions", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Chapter Append Race Playset",
      playsetIds
    );
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();

    await signSingletonInAs(creator);
    await Promise.all([
      addAdventureChapter({
        playsetId,
        chapterId: first,
        title: "Arrival",
        summary: "",
      }),
      addAdventureChapter({
        playsetId,
        chapterId: second,
        title: "What the Water Keeps",
        summary: "",
      }),
    ]);

    const chapters = await storedChapters(playsetId);
    expect(chapters.map((row) => row.id).sort()).toEqual(
      [first, second].sort()
    );
    expect(chapters.map((row) => row.sort_order).sort()).toEqual([0, 1]);
  });

  it("keeps the order someone else wrote when an edit lands after their reorder", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Chapter Edit After Reorder Playset",
      playsetIds
    );
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();

    await signSingletonInAs(creator);
    await addAdventureChapter({
      playsetId,
      chapterId: first,
      title: "Arrival",
      summary: "",
    });
    await addAdventureChapter({
      playsetId,
      chapterId: second,
      title: "What the Water Keeps",
      summary: "",
    });

    // The creator's own second tab reorders the story.
    const reordered = await creator.client.rpc("reorder_playset_chapters", {
      p_playset_id: playsetId,
      p_ordered_ids: [second, first],
    });
    expect(reordered.error).toBeNull();

    // This tab edits the chapter it loaded second. An edit writes no
    // story position, so the other tab's order stands.
    await saveAdventureChapter({
      playsetId,
      chapterId: first,
      title: "Arrival",
      summary: "Wading ashore.",
    });

    expect(
      (await storedChapters(playsetId)).map((row) => [
        row.id,
        row.sort_order,
      ])
    ).toEqual([
      [second, 0],
      [first, 1],
    ]);
  });

  it("refuses a stale reorder after someone else deleted a chapter, without putting it back", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Chapter Delete Then Reorder Playset",
      playsetIds
    );
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();

    await signSingletonInAs(creator);
    await addAdventureChapter({
      playsetId,
      chapterId: first,
      title: "Arrival",
      summary: "",
    });
    await addAdventureChapter({
      playsetId,
      chapterId: second,
      title: "What the Water Keeps",
      summary: "",
    });

    // The creator's own second tab deletes the first chapter.
    const deleted = await creator.client
      .from("playset_chapters")
      .delete()
      .eq("id", first);
    expect(deleted.error).toBeNull();

    await expect(
      reorderAdventureChapters({
        playsetId,
        chapterIds: [second, first],
      })
    ).rejects.toBeInstanceOf(ChangedElsewhereError);

    // Only the surviving chapter is there, with its own title.
    expect(await storedChapters(playsetId)).toEqual([
      {
        id: second,
        title: "What the Water Keeps",
        summary: "",
        sort_order: 1,
      },
    ]);
  });

  it("fails an edit of a chapter someone else deleted, without re-creating it", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Chapter Edit Deleted Playset",
      playsetIds
    );
    const chapterId = crypto.randomUUID();

    await signSingletonInAs(creator);
    await addAdventureChapter({
      playsetId,
      chapterId,
      title: "Arrival",
      summary: "Wading ashore.",
    });

    const deleted = await creator.client
      .from("playset_chapters")
      .delete()
      .eq("id", chapterId);
    expect(deleted.error).toBeNull();

    await expect(
      saveAdventureChapter({
        playsetId,
        chapterId,
        title: "Arrival",
        summary: "Wading ashore at dawn.",
      })
    ).rejects.toBeInstanceOf(EditedElsewhereError);

    expect(await storedChapters(playsetId)).toEqual([]);
  });

  it("refuses another signed-in user's save, reorder and delete, writing nothing", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Chapter Refusal Playset",
      playsetIds
    );
    const chapterId = crypto.randomUUID();

    // The creator adds one chapter, so the outsider has a real row to
    // aim at.
    await signSingletonInAs(creator);
    await addAdventureChapter({
      playsetId,
      chapterId,
      title: "Arrival",
      summary: "Wading ashore.",
    });
    await signSingletonOut();

    await signSingletonInAs(outsider);
    // Row-level security hides the adventure and its chapters from the
    // outsider, so each write is refused in the way its own call
    // reports: the append names an adventure the outsider cannot see and
    // fails with 23503, the save finds no row to update and says the
    // chapter is gone, the reorder's 23503 is reported as a list someone
    // else changed, and the delete removes no row and reports the
    // chapter not found.
    await expect(
      addAdventureChapter({
        playsetId,
        chapterId: crypto.randomUUID(),
        title: "Smuggled chapter",
        summary: "",
      })
    ).rejects.toMatchObject({ code: "23503" });
    await expect(
      saveAdventureChapter({
        playsetId,
        chapterId,
        title: "Renamed by a stranger",
        summary: "",
      })
    ).rejects.toBeInstanceOf(EditedElsewhereError);
    await expect(
      reorderAdventureChapters({ playsetId, chapterIds: [chapterId] })
    ).rejects.toBeInstanceOf(ChangedElsewhereError);
    await expect(
      deleteAdventureChapter({ playsetId, chapterId })
    ).rejects.toThrow(chapterKindDefinition.notFoundMessage);

    expect(await storedChapters(playsetId)).toEqual([
      {
        id: chapterId,
        title: "Arrival",
        summary: "Wading ashore.",
        sort_order: 0,
      },
    ]);
  });
});
