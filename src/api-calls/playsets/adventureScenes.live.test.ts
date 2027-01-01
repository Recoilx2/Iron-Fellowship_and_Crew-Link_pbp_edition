import { afterEach, describe, expect, it } from "vitest";

import {
  deleteAdventureScene,
  reorderAdventureScenes,
  saveAdventureScene,
} from "api-calls/playsets/adventureScenes";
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
// the signed-in client the Story section saves with -- a save inserts
// the scene under the id the form chose with every field, a second
// save under that id updates it instead of adding a copy, a save
// naming another chapter moves it there at the position it was given,
// the reorder writes one chapter's whole new order, deleting a scene
// takes only that scene, and another signed-in user's save is refused
// and writes nothing. They skip without a stack, like every other
// live test.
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

  it("saves a scene under the id the form chose, updates it on a repeat save, moves it, reorders a chapter and deletes it", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Scene Writes Playset",
      playsetIds
    );
    const { arrivalId, storyId } = await insertChapters(playsetId);

    await signSingletonInAs(creator);

    // The first save inserts the scene under the chosen id, with every
    // field.
    const harbourId = crypto.randomUUID();
    await saveAdventureScene({
      playsetId,
      sceneId: harbourId,
      chapterId: arrivalId,
      sortOrder: 1,
      values: sceneFields("The harbour at dusk", "Taking the job."),
    });
    expect(await storedScenes(playsetId, arrivalId)).toEqual([
      storedRow({
        id: harbourId,
        chapterId: arrivalId,
        sortOrder: 1,
        title: "The harbour at dusk",
        stakes: "Taking the job.",
      }),
    ]);

    // A repeat save under the same id updates that one scene.
    await saveAdventureScene({
      playsetId,
      sceneId: harbourId,
      chapterId: arrivalId,
      sortOrder: 1,
      values: sceneFields(
        "The harbour at dusk",
        "Whether the ledger leaves."
      ),
    });
    expect(await storedScenes(playsetId, arrivalId)).toEqual([
      storedRow({
        id: harbourId,
        chapterId: arrivalId,
        sortOrder: 1,
        title: "The harbour at dusk",
        stakes: "Whether the ledger leaves.",
      }),
    ]);

    // A second scene, then the chapter's whole new order in one write.
    const offerId = crypto.randomUUID();
    await saveAdventureScene({
      playsetId,
      sceneId: offerId,
      chapterId: arrivalId,
      sortOrder: 2,
      values: sceneFields("The Harbour-master's offer", ""),
    });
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

    // A save naming the other chapter moves the scene there, at the
    // position it was given.
    await saveAdventureScene({
      playsetId,
      sceneId: harbourId,
      chapterId: storyId,
      sortOrder: 0,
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
    expect((await storedScenes(playsetId, storyId)).map((row) => row.id)).toEqual(
      [harbourId]
    );

    // Deleting the scene takes only that scene.
    await deleteAdventureScene({ playsetId, sceneId: harbourId });
    expect(await storedScenes(playsetId, storyId)).toEqual([]);
    expect(
      (await storedScenes(playsetId, arrivalId)).map((row) => row.id)
    ).toEqual([offerId]);
  });

  it("refuses another signed-in user's save, writing nothing", { timeout: 60000 }, async () => {
    const creator = track(await createPerson(cfg, "creator"));
    const outsider = track(await createPerson(cfg, "outsider"));
    const playsetId = await insertPlaysetAs(
      creator,
      "Scene Refusal Playset",
      playsetIds
    );
    const { arrivalId } = await insertChapters(playsetId);

    await signSingletonInAs(outsider);
    await expect(
      saveAdventureScene({
        playsetId,
        sceneId: crypto.randomUUID(),
        chapterId: arrivalId,
        sortOrder: 0,
        values: sceneFields("Smuggled scene", ""),
      })
    ).rejects.toBeTruthy();

    expect(await storedScenes(playsetId, arrivalId)).toEqual([]);
  });
});
