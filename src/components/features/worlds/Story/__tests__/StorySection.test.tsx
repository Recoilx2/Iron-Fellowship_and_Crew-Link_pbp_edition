/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

import type { WorldChapterRow } from "stores/world/currentWorld/chapters/listenToWorldChapters";
import type { WorldSceneRow } from "stores/world/currentWorld/scenes/listenToWorldScenes";

// Seam under test: the World page's Story tab (#851) through the
// section itself -- every scene in play first, then each chapter in
// story order with its scenes, the status chips, a done scene's
// outcome and note, and Put in play saving through the new world scene
// call. The listeners and the store slices behind the maps are #826's
// tests (including its live one against the stack); the real browser
// flow is e2e/world-story.spec.ts.

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

function chapter(
  id: string,
  title: string,
  sortOrder: number,
  day: string
): WorldChapterRow {
  return {
    id,
    world_id: "world-1",
    title,
    summary: "",
    sort_order: sortOrder,
    created_at: `2026-12-${day}T00:00:00.000Z`,
    updated_at: `2026-12-${day}T00:00:00.000Z`,
  };
}

function scene(
  fields: Pick<WorldSceneRow, "id" | "chapter_id" | "title" | "sort_order"> &
    Partial<WorldSceneRow>
): WorldSceneRow {
  return {
    world_id: "world-1",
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
    status_changed_at: "2026-12-01T00:00:00.000Z",
    created_at: "2026-12-01T00:00:00.000Z",
    updated_at: "2026-12-01T00:00:00.000Z",
    ...fields,
  };
}

const fake = vi.hoisted(() => ({
  currentWorldId: "world-1" as string | undefined,
  chapterMap: {} as Record<string, WorldChapterRow>,
  sceneMap: {} as Record<string, WorldSceneRow>,
  scenesError: undefined as string | undefined,
  openDialog: vi.fn(),
  putSceneInPlay: vi.fn(async () => undefined),
}));

vi.mock("stores/store", () => ({
  useStore: (selector: (state: unknown) => unknown) =>
    selector({
      appState: { openDialog: fake.openDialog },
      worlds: {
        currentWorld: {
          currentWorldId: fake.currentWorldId,
          currentWorldChapters: { chapterMap: fake.chapterMap },
          currentWorldScenes: {
            sceneMap: fake.sceneMap,
            error: fake.scenesError,
          },
        },
      },
    }),
}));

vi.mock("api-calls/world/scenes/putSceneInPlay", () => ({
  putSceneInPlay: fake.putSceneInPlay,
}));

import { StorySection } from "../StorySection";

const theme = createTheme();

describe("StorySection", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    fake.currentWorldId = "world-1";
    fake.chapterMap = {};
    fake.sceneMap = {};
    fake.scenesError = undefined;
    fake.putSceneInPlay.mockReset();
    fake.putSceneInPlay.mockImplementation(async () => undefined);
  });

  function renderSection() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <StorySection />
        </ThemeProvider>
      );
    });
    return container;
  }

  function region(view: HTMLElement, name: string): HTMLElement {
    const found = view.querySelector<HTMLElement>(
      `section[aria-label="${name}"]`
    );
    if (!found) {
      throw new Error(
        `no region "${name}" among: ${Array.from(
          view.querySelectorAll("section")
        )
          .map((section) => section.getAttribute("aria-label"))
          .join(", ")}`
      );
    }
    return found;
  }

  it("lists every scene in play first, then each chapter in story order with its scenes", () => {
    // Seeded out of order on purpose: the chapters' sort order, not the
    // order they arrived in, decides the panels' order, and a scene's
    // own order decides its place inside its chapter.
    fake.chapterMap = {
      "chapter-b": chapter("chapter-b", "Descent", 2, "02"),
      "chapter-a": chapter("chapter-a", "Arrival", 1, "01"),
    };
    fake.sceneMap = {
      "scene-deep": scene({
        id: "scene-deep",
        chapter_id: "chapter-b",
        title: "The deep road",
        sort_order: 1,
      }),
      "scene-harbour": scene({
        id: "scene-harbour",
        chapter_id: "chapter-a",
        title: "The harbour",
        sort_order: 2,
      }),
      "scene-gate": scene({
        id: "scene-gate",
        chapter_id: "chapter-a",
        title: "The gate",
        sort_order: 1,
        status: "in_play",
        stakes: "Getting in alive, and unseen.",
        opening: "A rope, a lantern and cold black water.",
      }),
      "scene-lamp": scene({
        id: "scene-lamp",
        chapter_id: "chapter-b",
        title: "The lamp goes out",
        sort_order: 2,
        status: "in_play",
      }),
    };

    const view = renderSection();

    // Both scenes in play (a split party) at the top, in story order.
    const inPlay = region(view, "In play");
    expect(inPlay.textContent).toContain("The gate");
    expect(inPlay.textContent).toContain("The lamp goes out");
    expect(inPlay.textContent).not.toContain("The harbour");
    // A card carries its chapter, its stakes and how it opens.
    expect(inPlay.textContent).toContain("Arrival");
    expect(inPlay.textContent).toContain("Getting in alive, and unseen.");
    expect(inPlay.textContent).toContain(
      "A rope, a lantern and cold black water."
    );

    // Then the chapters in story order, each with its own scenes.
    const first = region(view, "Chapter 1: Arrival");
    const second = region(view, "Chapter 2: Descent");
    // Their story order decides which panel comes first on the page.
    expect(
      first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(inPlay.compareDocumentPosition(first)).toBeTruthy();
    expect(first.textContent).toContain("The gate");
    expect(first.textContent?.indexOf("The gate")).toBeLessThan(
      first.textContent?.indexOf("The harbour") ?? -1
    );
    expect(second.textContent).toContain("The deep road");
    expect(second.textContent).toContain("The lamp goes out");

    // A scene in play stays in its chapter, marked as in play there.
    expect(first.textContent).toContain("In play");

    // Nothing in play means no In play group at all.
    act(() => {
      root?.unmount();
    });
    container?.remove();
    fake.sceneMap = {
      "scene-harbour": scene({
        id: "scene-harbour",
        chapter_id: "chapter-a",
        title: "The harbour",
        sort_order: 1,
      }),
    };
    const quiet = renderSection();
    expect(quiet.querySelector('section[aria-label="In play"]')).toBeNull();
    expect(quiet.textContent).toContain("The harbour");
  });

  it("chips each scene's status and shows a done scene's outcome and note", () => {
    fake.chapterMap = {
      "chapter-a": chapter("chapter-a", "Arrival", 1, "01"),
      "chapter-converted": chapter(
        "chapter-converted",
        "The converted steps",
        2,
        "02"
      ),
    };
    fake.sceneMap = {
      "scene-done": scene({
        id: "scene-done",
        chapter_id: "chapter-a",
        title: "The bell tolls",
        sort_order: 1,
        status: "done",
        outcome: "win",
        outcome_note: "**The tower door is open.**",
      }),
      "scene-done-bare": scene({
        id: "scene-done-bare",
        chapter_id: "chapter-converted",
        title: "A converted step",
        sort_order: 1,
        status: "done",
      }),
      "scene-upcoming": scene({
        id: "scene-upcoming",
        chapter_id: "chapter-a",
        title: "The harbour",
        sort_order: 3,
      }),
    };

    const view = renderSection();
    const panel = region(view, "Chapter 1: Arrival");

    // Every scene wears its status.
    expect(panel.textContent).toContain("Upcoming");
    expect(panel.textContent).toContain("Done");

    // The done scene says how it turned out, and its note renders as
    // Markdown through the shared renderer.
    expect(panel.textContent).toContain("Win");
    expect(panel.querySelector("strong")?.textContent).toBe(
      "The tower door is open."
    );

    // A step converted from a done plot step is a done scene that says
    // nothing more: done never said how it went.
    const converted = region(view, "Chapter 2: The converted steps");
    expect(converted.textContent).toContain("Done");
    for (const outcome of ["Win", "Lose", "Skip"]) {
      expect(converted.textContent).not.toContain(outcome);
    }
  });

  it("puts an upcoming scene in play through the world scene call, showing it at once", async () => {
    fake.chapterMap = {
      "chapter-a": chapter("chapter-a", "Arrival", 1, "01"),
    };
    fake.sceneMap = {
      "scene-harbour": scene({
        id: "scene-harbour",
        chapter_id: "chapter-a",
        title: "The harbour",
        sort_order: 1,
      }),
      "scene-gate": scene({
        id: "scene-gate",
        chapter_id: "chapter-a",
        title: "The gate",
        sort_order: 2,
      }),
    };

    const view = renderSection();
    const before = region(view, "Chapter 1: Arrival");
    const putInPlay = Array.from(before.querySelectorAll("button")).filter(
      (button) => button.getAttribute("aria-label") === "Put The harbour in play"
    );
    expect(putInPlay).toHaveLength(1);

    await act(async () => {
      putInPlay[0].dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });

    // The call saves the status; the story order of the world is the
    // listener's job (#826), so the save is what this proves.
    expect(fake.putSceneInPlay).toHaveBeenCalledWith({
      worldId: "world-1",
      sceneId: "scene-harbour",
    });
    // The scene shows under In play at once, without waiting for the
    // listener's round trip.
    const inPlay = region(view, "In play");
    expect(inPlay.textContent).toContain("The harbour");
    expect(inPlay.textContent).not.toContain("The gate");
  });

  it("keeps a scene out of In play when its save is refused", async () => {
    fake.chapterMap = {
      "chapter-a": chapter("chapter-a", "Arrival", 1, "01"),
    };
    fake.sceneMap = {
      "scene-harbour": scene({
        id: "scene-harbour",
        chapter_id: "chapter-a",
        title: "The harbour",
        sort_order: 1,
      }),
    };
    fake.putSceneInPlay.mockImplementation(async () => {
      throw new Error("Failed to put scene in play.");
    });

    const view = renderSection();
    const panel = region(view, "Chapter 1: Arrival");
    const button = Array.from(panel.querySelectorAll("button")).find(
      (candidate) =>
        candidate.getAttribute("aria-label") === "Put The harbour in play"
    );
    expect(button).toBeDefined();

    await act(async () => {
      button?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true })
      );
    });

    // The refused save leaves the scene upcoming: it is not reported as
    // in play, and no In play group is invented for it.
    expect(fake.putSceneInPlay).toHaveBeenCalled();
    expect(view.querySelector('section[aria-label="In play"]')).toBeNull();
    expect(region(view, "Chapter 1: Arrival").textContent).toContain(
      "Upcoming"
    );
  });

  it("says so when there is no story yet, and when scenes could not be loaded", () => {
    const empty = renderSection();
    expect(empty.textContent).toContain("No scenes yet.");

    act(() => {
      root?.unmount();
    });
    container?.remove();
    fake.scenesError = "permission denied";
    const failed = renderSection();
    expect(failed.textContent).toContain("The story could not be loaded.");
  });
});
