import { beforeEach, describe, expect, it, vi } from "vitest";
import { createWorldSlice } from "stores/world/world.slice";
import type { WorldChapterRow } from "stores/world/currentWorld/chapters/listenToWorldChapters";
import type { WorldSceneRow } from "stores/world/currentWorld/scenes/listenToWorldScenes";
import { sortedChapters } from "stores/world/currentWorld/chapters/sortedChapters";
import { sortedScenes } from "stores/world/currentWorld/scenes/sortedScenes";

/**
 * The current world store's chapters and scenes slices (#826): each
 * slice loads its world's rows through its listener and applies every
 * later change, and the scenes slice keeps them in story order.
 */

const chaptersListener = vi.hoisted(() => ({
  onChange: undefined as ((chapters: WorldChapterRow[]) => void) | undefined,
  isGM: undefined as boolean | undefined,
  unsubscribe: vi.fn(),
}));

vi.mock(
  "stores/world/currentWorld/chapters/listenToWorldChapters",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("stores/world/currentWorld/chapters/listenToWorldChapters")
    >()),
    listenToWorldChapters: vi.fn(
      (
        _worldId: string,
        onChange: (chapters: WorldChapterRow[]) => void,
        _onError?: (error: unknown) => void,
        isGM = false
      ) => {
        chaptersListener.onChange = onChange;
        chaptersListener.isGM = isGM;
        return chaptersListener.unsubscribe;
      }
    ),
  })
);

const scenesListener = vi.hoisted(() => ({
  onChange: undefined as ((scenes: WorldSceneRow[]) => void) | undefined,
  isGM: undefined as boolean | undefined,
  unsubscribe: vi.fn(),
}));

vi.mock(
  "stores/world/currentWorld/scenes/listenToWorldScenes",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("stores/world/currentWorld/scenes/listenToWorldScenes")
    >()),
    listenToWorldScenes: vi.fn(
      (
        _worldId: string,
        onChange: (scenes: WorldSceneRow[]) => void,
        _onError?: (error: unknown) => void,
        isGM = false
      ) => {
        scenesListener.onChange = onChange;
        scenesListener.isGM = isGM;
        return scenesListener.unsubscribe;
      }
    ),
  })
);

type TestState = {
  worlds: ReturnType<typeof createWorldSlice>;
  rules: { rebuildRules: () => void };
  auth: { uid: string };
};

function chapter(
  id: string,
  title: string,
  sortOrder: number
): WorldChapterRow {
  return {
    id,
    world_id: "world-1",
    title,
    summary: "",
    sort_order: sortOrder,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

function scene(
  id: string,
  chapterId: string,
  sortOrder: number,
  title = id
): WorldSceneRow {
  return {
    id,
    world_id: "world-1",
    chapter_id: chapterId,
    sort_order: sortOrder,
    title,
    opening: "",
    stakes: "",
    intent: "",
    win_outcome: "",
    lose_outcome: "",
    skip_outcome: "",
    notes: "",
    npc_ids: [],
    place_ids: [],
    handout_ids: [],
    threat_ids: [],
    picture_ids: [],
    passage_book: null,
    passage_section: null,
    status: "upcoming",
    outcome: "none",
    outcome_note: "",
    status_changed_at: "2026-01-01T00:00:00.000Z",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

function createTestState() {
  const state = {
    auth: { uid: "gm-1" },
    rules: { rebuildRules: vi.fn() },
    campaigns: { currentCampaign: { currentCampaign: undefined } },
  } as unknown as TestState;
  const set = (updater: (store: TestState) => void) => {
    updater(state);
  };
  state.worlds = createWorldSlice(
    set as never,
    (() => state) as never,
    undefined as never
  );
  return state;
}

describe("current-world chapters and scenes (#826)", () => {
  beforeEach(() => {
    chaptersListener.onChange = undefined;
    chaptersListener.isGM = undefined;
    chaptersListener.unsubscribe.mockClear();
    scenesListener.onChange = undefined;
    scenesListener.isGM = undefined;
    scenesListener.unsubscribe.mockClear();
  });

  it("loads a world GM's chapters and scenes, applies an insert, an update and a delete, and clears them when the world changes", () => {
    const state = createTestState();
    state.worlds.currentWorld.setCurrentWorldId("world-1");

    const unsubscribeChapters =
      state.worlds.currentWorld.currentWorldChapters.subscribe("world-1", true);
    const unsubscribeScenes =
      state.worlds.currentWorld.currentWorldScenes.subscribe("world-1", true);
    // Both listeners know the viewer is a world GM: only a GM binds the
    // GM-only topics these families publish on.
    expect(chaptersListener.isGM).toBe(true);
    expect(scenesListener.isGM).toBe(true);
    expect(chaptersListener.onChange).toBeDefined();
    expect(scenesListener.onChange).toBeDefined();

    // The first snapshot fills each slice.
    const arrival = chapter("chapter-1", "Arrival", 1);
    chaptersListener.onChange!([arrival]);
    scenesListener.onChange!([scene("scene-1", "chapter-1", 1)]);
    expect(
      Object.keys(state.worlds.currentWorld.currentWorldChapters.chapterMap)
    ).toEqual(["chapter-1"]);
    expect(
      Object.keys(state.worlds.currentWorld.currentWorldScenes.sceneMap)
    ).toEqual(["scene-1"]);

    // An insert arrives without a reload.
    const descent = chapter("chapter-2", "Descent", 2);
    chaptersListener.onChange!([arrival, descent]);
    scenesListener.onChange!([
      scene("scene-1", "chapter-1", 1),
      scene("scene-2", "chapter-2", 1),
    ]);
    expect(
      Object.keys(state.worlds.currentWorld.currentWorldChapters.chapterMap).sort()
    ).toEqual(["chapter-1", "chapter-2"]);
    expect(
      Object.keys(state.worlds.currentWorld.currentWorldScenes.sceneMap).sort()
    ).toEqual(["scene-1", "scene-2"]);

    // A co-GM's rename and a scene's title change show at once.
    chaptersListener.onChange!([
      { ...arrival, title: "Arrival at the docks" },
      descent,
    ]);
    scenesListener.onChange!([
      scene("scene-1", "chapter-1", 1, "The harbour"),
      scene("scene-2", "chapter-2", 1),
    ]);
    expect(
      state.worlds.currentWorld.currentWorldChapters.chapterMap["chapter-1"].title
    ).toBe("Arrival at the docks");
    expect(
      state.worlds.currentWorld.currentWorldScenes.sceneMap["scene-1"].title
    ).toBe("The harbour");

    // A delete drops the row.
    chaptersListener.onChange!([descent]);
    scenesListener.onChange!([scene("scene-2", "chapter-2", 1)]);
    expect(
      Object.keys(state.worlds.currentWorld.currentWorldChapters.chapterMap)
    ).toEqual(["chapter-2"]);
    expect(
      Object.keys(state.worlds.currentWorld.currentWorldScenes.sceneMap)
    ).toEqual(["scene-2"]);

    // Changing the world clears both slices.
    state.worlds.currentWorld.setCurrentWorldId("world-2");
    expect(
      state.worlds.currentWorld.currentWorldChapters.chapterMap
    ).toEqual({});
    expect(state.worlds.currentWorld.currentWorldScenes.sceneMap).toEqual({});

    unsubscribeChapters();
    unsubscribeScenes();
    expect(chaptersListener.unsubscribe).toHaveBeenCalled();
    expect(scenesListener.unsubscribe).toHaveBeenCalled();
  });

  it("keeps chapters in order and scenes in story order: chapter order, then scene order", () => {
    const state = createTestState();
    state.worlds.currentWorld.setCurrentWorldId("world-1");
    state.worlds.currentWorld.currentWorldChapters.subscribe("world-1", true);
    state.worlds.currentWorld.currentWorldScenes.subscribe("world-1", true);

    // Chapters arrive out of order; scenes arrive in an order that is
    // neither a chapter's order nor a scene's.
    chaptersListener.onChange!([
      chapter("chapter-2", "Descent", 2),
      chapter("chapter-1", "Arrival", 1),
    ]);
    scenesListener.onChange!([
      scene("scene-1", "chapter-2", 1),
      scene("scene-3", "chapter-1", 2),
      scene("scene-2", "chapter-1", 1),
    ]);

    const chapterMap =
      state.worlds.currentWorld.currentWorldChapters.chapterMap;
    const sceneMap = state.worlds.currentWorld.currentWorldScenes.sceneMap;
    expect(sortedChapters(chapterMap).map((row) => row.id)).toEqual([
      "chapter-1",
      "chapter-2",
    ]);
    expect(sortedScenes(sceneMap, chapterMap).map((row) => row.id)).toEqual([
      "scene-2",
      "scene-3",
      "scene-1",
    ]);

    // A scene whose chapter is not loaded yet lists after the loaded
    // chapters rather than disappearing from the view.
    scenesListener.onChange!([
      scene("scene-1", "chapter-2", 1),
      scene("scene-2", "chapter-1", 1),
      scene("scene-9", "chapter-3", 1),
    ]);
    expect(
      sortedScenes(
        state.worlds.currentWorld.currentWorldScenes.sceneMap,
        chapterMap
      ).map((row) => row.id)
    ).toEqual(["scene-2", "scene-1", "scene-9"]);
  });
});
