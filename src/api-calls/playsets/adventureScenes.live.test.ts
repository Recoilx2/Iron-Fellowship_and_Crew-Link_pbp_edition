import { afterEach, describe, expect, it } from "vitest";

import {
  addAdventureScene,
  deleteAdventureScene,
  reorderAdventureScenes,
  saveAdventureScene,
} from "api-calls/playsets/adventureScenes";
import { sceneKindDefinition } from "api-calls/playsets/adventureKinds/sceneKind";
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

interface SceneRow {
  id: string;
  chapter_id: string;
  sort_order: number;
  title: string;
  opening: string;
  stakes: string;
  intent: string;
  win_outcome: string;
  lose_outcome: string;
  skip_outcome: string;
  notes: string;
}

const OPENING = "Fog rolls over the quay.";
const INTENT = "Orrin offers coin and mentions a deadline.";
const WIN = "You take the job on good terms.";
const LOSE = "Orrin knows you are suspicious.";
const SKIP = "Cut to the boat.";
const NOTES = "Orrin lies about the tide.";

/** Every field a scene holds, as the form sends them. */
function sceneFields(title: string, stakes: string) {
  return {
    title,
    opening: OPENING,
    stakes,
    intent: INTENT,
    winOutcome: WIN,
    loseOutcome: LOSE,
    skipOutcome: SKIP,
    notes: NOTES,
  };
}

/** A scene as the adventure's rows hold it, written out independently. */
function storedRow(params: {
  id: string;
  chapterId: string;
  sortOrder: number;
  title: string;
  stakes: string;
}): SceneRow {
  return {
    id: params.id,
    chapter_id: params.chapterId,
    sort_order: params.sortOrder,
    title: params.title,
    opening: OPENING,
    stakes: params.stakes,
    intent: INTENT,
    win_outcome: WIN,
    lose_outcome: LOSE,
    skip_outcome: SKIP,
    notes: NOTES,
  };
}

// Seam under test: the scene writes (#839) against the stack, through
// the signed-in client the Story section saves with -- adding a scene
// puts it after its chapter's last one with every field, a retry under
// that id updates it instead of adding a copy, an edit writes its
// content and only writes its chapter when that changed (to the end of
// it), the reorder writes one chapter's whole new order, deleting a
// scene takes only that scene -- and the concurrent cases the review
// named: the "other tab" is the same creator's own second client, so a
// real creator editing twice at once. A delete followed by a stale
// reorder refuses without putting the scene back, an edit after
// someone else's reorder keeps their order, two appends to one chapter
// take different places, an edit of a deleted scene fails without
// re-creating it, and another signed-in user's save, reorder and
// delete are refused and write nothing. They skip without a stack,
// like every other live test.
describe.skipIf(!config)("adventure scene writes", () => {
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

  /** The scenes of one chapter, as stored, in story order. */
  async function storedScenes(
    playsetId: string,
    chapterId: string
  ): Promise<SceneRow[]> {
    const { data, error } = await adminClient(cfg)
      .from("playset_scenes")
      .select(
        "id,chapter_id,sort_order,title,opening,stakes,intent,win_outcome,lose_outcome,skip_outcome,notes"
      )
      .eq("playset_id", playsetId)
      .eq("chapter_id", chapterId)
      .order("sort_order", { ascending: true });
    expect(error).toBeNull();
    return (data ?? []) as SceneRow[];
  }

  /** Every scene of the adventure, whatever its chapter. */
  async function allScenes(playsetId: string): Promise<SceneRow[]> {
    const { data, error } = await adminClient(cfg)
      .from("playset_scenes")
      .select(
        "id,chapter_id,sort_order,title,opening,stakes,intent,win_outcome,lose_outcome,skip_outcome,notes"
      )
      .eq("playset_id", playsetId)
      .order("sort_order", { ascending: true });
    expect(error).toBeNull();
    return (data ?? []) as SceneRow[];
  }

  /** Two chapters of one adventure: Arrival, and Story after it. */
  async function insertChapters(
    playsetId: string
  ): Promise<{ arrivalId: string; storyId: string }> {
    const arrival = await adminClient(cfg)
      .from("playset_chapters")
      .insert({
        playset_id: playsetId,
        title: "Arrival",
        summary: "",
        sort_order: 0,
      })
      .select("id")
      .single();
    expect(arrival.error).toBeNull();
    const story = await adminClient(cfg)
      .from("playset_chapters")
      .insert({
        playset_id: playsetId,
        title: "Story",
        summary: "",
        sort_order: 1,
      })
      .select("id")
      .single();
    expect(story.error).toBeNull();
    return { arrivalId: arrival.data!.id, storyId: story.data!.id };
  }

  it("adds a scene under the id the form chose, updates it on a repeat add, moves it, reorders a chapter and deletes it", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Scene Writes Playset",
      playsetIds
    );
    const { arrivalId, storyId } = await insertChapters(playsetId);

    await signSingletonInAs(creator);

    // The first add puts the scene after the chapter's last one -- the
    // chapter is empty, so place 0 -- under the chosen id, with every
    // field.
    const harbourId = crypto.randomUUID();
    await addAdventureScene({
      playsetId,
      sceneId: harbourId,
      chapterId: arrivalId,
      values: sceneFields("The harbour at dusk", "Taking the job."),
    });
    expect(await storedScenes(playsetId, arrivalId)).toEqual([
      storedRow({
        id: harbourId,
        chapterId: arrivalId,
        sortOrder: 0,
        title: "The harbour at dusk",
        stakes: "Taking the job.",
      }),
    ]);

    // A repeat add under the same id -- a retry after a lost reply --
    // updates that scene instead of adding a copy.
    await addAdventureScene({
      playsetId,
      sceneId: harbourId,
      chapterId: arrivalId,
      values: sceneFields(
        "The harbour at dusk",
        "Whether the ledger leaves."
      ),
    });
    expect(await storedScenes(playsetId, arrivalId)).toEqual([
      storedRow({
        id: harbourId,
        chapterId: arrivalId,
        sortOrder: 0,
        title: "The harbour at dusk",
        stakes: "Whether the ledger leaves.",
      }),
    ]);

    // A second scene lands after it, then the chapter's whole new order
    // goes in one write.
    const offerId = crypto.randomUUID();
    await addAdventureScene({
      playsetId,
      sceneId: offerId,
      chapterId: arrivalId,
      values: sceneFields("The Harbour-master's offer", ""),
    });
    expect(
      (await storedScenes(playsetId, arrivalId)).map((row) => [
        row.title,
        row.sort_order,
      ])
    ).toEqual([
      ["The harbour at dusk", 0],
      ["The Harbour-master's offer", 1],
    ]);
    await reorderAdventureScenes({
      playsetId,
      chapterId: arrivalId,
      sceneIds: [offerId, harbourId],
    });
    expect(
      (await storedScenes(playsetId, arrivalId)).map((row) => [
        row.title,
        row.sort_order,
      ])
    ).toEqual([
      ["The Harbour-master's offer", 0],
      ["The harbour at dusk", 1],
    ]);

    // An edit naming the other chapter moves the scene there, and the
    // database puts it after that chapter's last scene -- no position
    // travels from the caller.
    await saveAdventureScene({
      playsetId,
      sceneId: harbourId,
      chapterId: storyId,
      values: sceneFields(
        "The harbour at dusk",
        "Whether the ledger leaves."
      ),
    });
    expect(await storedScenes(playsetId, arrivalId)).toEqual([
      storedRow({
        id: offerId,
        chapterId: arrivalId,
        sortOrder: 0,
        title: "The Harbour-master's offer",
        stakes: "",
      }),
    ]);
    expect(await storedScenes(playsetId, storyId)).toEqual([
      storedRow({
        id: harbourId,
        chapterId: storyId,
        sortOrder: 0,
        title: "The harbour at dusk",
        stakes: "Whether the ledger leaves.",
      }),
    ]);

    // Deleting the scene takes only that scene.
    await deleteAdventureScene({ playsetId, sceneId: harbourId });
    expect(await storedScenes(playsetId, storyId)).toEqual([]);
    expect(
      (await storedScenes(playsetId, arrivalId)).map((row) => row.id)
    ).toEqual([offerId]);
  });

  it("refuses a stale reorder after someone else deleted a scene, without putting it back", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Scene Delete Then Reorder Playset",
      playsetIds
    );
    const { arrivalId } = await insertChapters(playsetId);
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();

    await signSingletonInAs(creator);
    await addAdventureScene({
      playsetId,
      sceneId: first,
      chapterId: arrivalId,
      values: sceneFields("The harbour at dusk", "Taking the job."),
    });
    await addAdventureScene({
      playsetId,
      sceneId: second,
      chapterId: arrivalId,
      values: sceneFields("The Harbour-master's offer", ""),
    });

    // The creator's own second tab deletes the first scene, while this
    // tab still shows both.
    const otherTab = creator.client
      .from("playset_scenes")
      .delete()
      .eq("id", first);
    const deleted = await otherTab;
    expect(deleted.error).toBeNull();

    // The stale order names the deleted scene: the reorder refuses
    // rather than re-inserting a blank scene under its id.
    await expect(
      reorderAdventureScenes({
        playsetId,
        chapterId: arrivalId,
        sceneIds: [second, first],
      })
    ).rejects.toBeInstanceOf(ChangedElsewhereError);

    // Only the surviving scene is there, with its own title, and the
    // chapter's order is untouched.
    expect(await allScenes(playsetId)).toEqual([
      storedRow({
        id: second,
        chapterId: arrivalId,
        sortOrder: 1,
        title: "The Harbour-master's offer",
        stakes: "",
      }),
    ]);
  });

  it("keeps the order someone else wrote when an edit lands after their reorder", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Scene Edit After Reorder Playset",
      playsetIds
    );
    const { arrivalId } = await insertChapters(playsetId);
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();

    await signSingletonInAs(creator);
    await addAdventureScene({
      playsetId,
      sceneId: first,
      chapterId: arrivalId,
      values: sceneFields("The harbour at dusk", "Taking the job."),
    });
    await addAdventureScene({
      playsetId,
      sceneId: second,
      chapterId: arrivalId,
      values: sceneFields("The Harbour-master's offer", ""),
    });

    // The creator's own second tab reorders the chapter: the offer
    // first, the harbour second.
    const reordered = await creator.client.rpc("reorder_playset_scenes", {
      p_playset_id: playsetId,
      p_chapter_id: arrivalId,
      p_ordered_ids: [second, first],
    });
    expect(reordered.error).toBeNull();

    // This tab still holds the order it loaded and edits a scene's
    // text. An edit names no chapter (the creator did not change it) and
    // no position, so the other tab's order stands and nothing ends up
    // sharing a place.
    await saveAdventureScene({
      playsetId,
      sceneId: first,
      values: sceneFields("The harbour at dusk", "Whether the ledger leaves."),
    });

    expect(
      (await storedScenes(playsetId, arrivalId)).map((row) => [
        row.id,
        row.sort_order,
        row.stakes,
      ])
    ).toEqual([
      [second, 0, ""],
      [first, 1, "Whether the ledger leaves."],
    ]);
  });

  it("leaves a scene where someone else moved it when an edit names no chapter", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Scene Edit After Move Playset",
      playsetIds
    );
    const { arrivalId, storyId } = await insertChapters(playsetId);
    const sceneId = crypto.randomUUID();

    await signSingletonInAs(creator);
    await addAdventureScene({
      playsetId,
      sceneId,
      chapterId: arrivalId,
      values: sceneFields("The harbour at dusk", "Taking the job."),
    });

    // The creator's own second tab moves the scene on to the Story
    // chapter, while this tab still shows it in Arrival.
    const moved = await creator.client.rpc("move_playset_scene", {
      p_playset_id: playsetId,
      p_scene_id: sceneId,
      p_chapter_id: storyId,
    });
    expect(moved.error).toBeNull();

    // This tab edits the scene's text without choosing a chapter -- it
    // never touched the chapter box. The move the other tab made
    // stands: an edit only writes a chapter the creator chose.
    await saveAdventureScene({
      playsetId,
      sceneId,
      values: sceneFields("The harbour at dusk", "Whether the ledger leaves."),
    });

    expect(await storedScenes(playsetId, arrivalId)).toEqual([]);
    expect(await storedScenes(playsetId, storyId)).toEqual([
      storedRow({
        id: sceneId,
        chapterId: storyId,
        sortOrder: 0,
        title: "The harbour at dusk",
        stakes: "Whether the ledger leaves.",
      }),
    ]);
  });

  it("gives two scenes added to one chapter at once different places", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Scene Append Race Playset",
      playsetIds
    );
    const { arrivalId } = await insertChapters(playsetId);
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();

    await signSingletonInAs(creator);
    await Promise.all([
      addAdventureScene({
        playsetId,
        sceneId: first,
        chapterId: arrivalId,
        values: sceneFields("The harbour at dusk", "Taking the job."),
      }),
      addAdventureScene({
        playsetId,
        sceneId: second,
        chapterId: arrivalId,
        values: sceneFields("The Harbour-master's offer", ""),
      }),
    ]);

    // Both are there, each with its own place: the chapter row is
    // locked while the place is read, so neither append sees an empty
    // chapter.
    const scenes = await storedScenes(playsetId, arrivalId);
    expect(scenes.map((row) => row.id).sort()).toEqual([first, second].sort());
    expect(scenes.map((row) => row.sort_order).sort()).toEqual([0, 1]);
  });

  it("fails an edit of a scene someone else deleted, without re-creating it", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Scene Edit Deleted Playset",
      playsetIds
    );
    const { arrivalId } = await insertChapters(playsetId);
    const sceneId = crypto.randomUUID();

    await signSingletonInAs(creator);
    await addAdventureScene({
      playsetId,
      sceneId,
      chapterId: arrivalId,
      values: sceneFields("The harbour at dusk", "Taking the job."),
    });

    // The creator's own second tab deletes the scene this tab holds.
    const deleted = await creator.client
      .from("playset_scenes")
      .delete()
      .eq("id", sceneId);
    expect(deleted.error).toBeNull();

    // The edit has no row to update: it says the scene is gone, and no
    // blank scene appears under the id.
    await expect(
      saveAdventureScene({
        playsetId,
        sceneId,
        values: sceneFields(
          "The harbour at dusk",
          "Whether the ledger leaves."
        ),
      })
    ).rejects.toBeInstanceOf(EditedElsewhereError);

    expect(await allScenes(playsetId)).toEqual([]);
  });

  it("refuses another signed-in user's save, reorder and delete, writing nothing", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Scene Refusal Playset",
      playsetIds
    );
    const { arrivalId } = await insertChapters(playsetId);
    const sceneId = crypto.randomUUID();

    // The creator adds one scene, so the outsider has a real row to
    // aim at.
    await signSingletonInAs(creator);
    await addAdventureScene({
      playsetId,
      sceneId,
      chapterId: arrivalId,
      values: sceneFields("The harbour at dusk", "Taking the job."),
    });
    await signSingletonOut();

    await signSingletonInAs(outsider);
    // Row-level security hides the adventure's chapters and scenes from
    // the outsider, so each write is refused in the way its own call
    // reports: the append names a chapter the outsider cannot see and
    // fails with 23503, the save finds no row to update and says the
    // scene is gone, the reorder's 23503 is reported as a list someone
    // else changed, and the delete removes no row and reports the scene
    // not found.
    await expect(
      addAdventureScene({
        playsetId,
        sceneId: crypto.randomUUID(),
        chapterId: arrivalId,
        values: sceneFields("Smuggled scene", ""),
      })
    ).rejects.toMatchObject({ code: "23503" });
    await expect(
      saveAdventureScene({
        playsetId,
        sceneId,
        chapterId: arrivalId,
        values: sceneFields("Renamed by a stranger", ""),
      })
    ).rejects.toBeInstanceOf(EditedElsewhereError);
    await expect(
      reorderAdventureScenes({
        playsetId,
        chapterId: arrivalId,
        sceneIds: [sceneId],
      })
    ).rejects.toBeInstanceOf(ChangedElsewhereError);
    await expect(
      deleteAdventureScene({ playsetId, sceneId })
    ).rejects.toThrow(sceneKindDefinition.notFoundMessage);

    // Not one of those writes landed: the creator's scene is as it was.
    expect(await storedScenes(playsetId, arrivalId)).toEqual([
      storedRow({
        id: sceneId,
        chapterId: arrivalId,
        sortOrder: 0,
        title: "The harbour at dusk",
        stakes: "Taking the job.",
      }),
    ]);
  });
});
