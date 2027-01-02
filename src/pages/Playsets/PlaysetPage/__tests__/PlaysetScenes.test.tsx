/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

/**
 * Seam under test: the Story section's scene rows and controls (#839,
 * spec #708, user story 1) at their public boundaries. The section
 * lists each chapter's scenes with their titles and the first line of
 * their stakes, opens the one scene form on Add scene and Edit, saves
 * the new scene at the end of the chapter it was added under, lets a
 * form save move a scene to the end of another chapter, moves a scene
 * among its own chapter's scenes with the arrows and asks before
 * deleting it. What this misses: the adventure scene calls and the
 * database behind them, and the reloads (the browser spec for
 * adventure scenes).
 */

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();

const listPlaysetChapters = vi.hoisted(() => vi.fn());
const addAdventureScene = vi.hoisted(() => vi.fn());
const saveAdventureScene = vi.hoisted(() => vi.fn());
const reorderAdventureScenes = vi.hoisted(() => vi.fn());
const deleteAdventureScene = vi.hoisted(() => vi.fn());
const confirm = vi.hoisted(() => vi.fn());

vi.mock("api-calls/playsets/listPlaysetChapters", () => ({
  listPlaysetChapters,
}));
vi.mock("api-calls/playsets/adventureScenes", () => ({
  addAdventureScene,
  saveAdventureScene,
  reorderAdventureScenes,
  deleteAdventureScene,
}));
vi.mock("material-ui-confirm", () => ({
  useConfirm: () => confirm,
}));
vi.mock("components/shared/MarkdownRenderer", () => ({
  MarkdownRenderer: (props: { markdown: string }) => (
    <div>{props.markdown}</div>
  ),
}));

import { ChangedElsewhereError } from "functions/concurrentEdits";
import { PlaysetStory } from "../PlaysetStory";

/** One chapter row of an adventure, as the Story section reads it. */
function chapterRow(overrides: {
  id: string;
  title: string;
  summary?: string;
  sort_order: number;
}) {
  return {
    playset_id: "playset-1",
    summary: "",
    created_at: "2027-01-01T00:00:00.000Z",
    updated_at: "2027-01-01T00:00:00.000Z",
    ...overrides,
  };
}

/** One scene row of a chapter, with every field a scene holds. */
function sceneRow(overrides: {
  id: string;
  chapter_id: string;
  title: string;
  sort_order: number;
  opening?: string;
  stakes?: string;
  intent?: string;
  win_outcome?: string;
  lose_outcome?: string;
  skip_outcome?: string;
  notes?: string;
}) {
  return {
    playset_id: "playset-1",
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
    created_at: "2027-01-01T00:00:00.000Z",
    updated_at: "2027-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("the Story section's scenes (#839)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    confirm.mockResolvedValue(undefined);
    addAdventureScene.mockResolvedValue(undefined);
    saveAdventureScene.mockResolvedValue(undefined);
    reorderAdventureScenes.mockResolvedValue(undefined);
    deleteAdventureScene.mockResolvedValue(undefined);
    listPlaysetChapters.mockResolvedValue([
      {
        chapter: chapterRow({
          id: "chapter-arrival",
          title: "Arrival",
          sort_order: 0,
        }),
        scenes: [
          sceneRow({
            id: "scene-harbour",
            chapter_id: "chapter-arrival",
            title: "The harbour at dusk",
            sort_order: 0,
            stakes: "Taking the job.\nAnd how much the party learns.",
            opening: "Fog rolls over the quay.",
          }),
          sceneRow({
            id: "scene-offer",
            chapter_id: "chapter-arrival",
            title: "The Harbour-master's offer",
            sort_order: 2,
          }),
        ],
      },
      {
        chapter: chapterRow({
          id: "chapter-story",
          title: "Story",
          sort_order: 1,
        }),
        scenes: [],
      },
    ]);
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  async function settle() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  async function renderStory() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <PlaysetStory playsetId={"playset-1"} />
        </ThemeProvider>
      );
    });
    await settle();
  }

  function fieldByLabel(label: string): HTMLElement | null {
    const match = [...document.body.querySelectorAll("label")].find(
      (entry) => entry.textContent === label
    );
    if (!match) return null;
    const id = match.htmlFor;
    return id
      ? document.body.querySelector(`[id='${id}']`)
      : (match.parentElement?.querySelector("input, textarea, select") ?? null);
  }

  function setFieldValue(label: string, value: string) {
    const field = fieldByLabel(label) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
      | null;
    if (!field) throw new Error(`field ${label} not found`);
    const proto =
      field.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : field.tagName === "SELECT"
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(field, value);
    field.dispatchEvent(
      new Event(field.tagName === "SELECT" ? "change" : "input", {
        bubbles: true,
      })
    );
  }

  async function clickButton(name: string) {
    const button =
      [...document.body.querySelectorAll("button")].find(
        (entry) =>
          (entry.getAttribute("aria-label") ?? entry.textContent ?? "").trim() ===
          name
      ) ?? undefined;
    if (!button) throw new Error(`button ${name} not found`);
    act(() => {
      button.click();
    });
    await settle();
  }

  /** The scenes one chapter panel lists, by the headings it shows, in order. */
  function sceneTitles(chapterNumber: number): string[] {
    const panel = document.body.querySelectorAll("section")[chapterNumber];
    return [...panel.querySelectorAll("h4")].map(
      (heading) => heading.textContent ?? ""
    );
  }

  it("lists each scene with its title and its stakes' first line, and its own controls", async () => {
    await renderStory();

    const panels = [...document.body.querySelectorAll("section")];
    expect(panels.map((panel) => panel.getAttribute("aria-label"))).toEqual([
      "Chapter 1: Arrival",
      "Chapter 2: Story",
    ]);
    expect(sceneTitles(0)).toEqual([
      "The harbour at dusk",
      "The Harbour-master's offer",
    ]);
    // A scene row shows its title and the first line of its stakes,
    // never the rest of them.
    expect(panels[0].textContent).toContain("Taking the job.");
    expect(panels[0].textContent).not.toContain(
      "And how much the party learns."
    );

    // Edit, the arrows and Delete sit on every scene row; the first
    // scene cannot move up and the last cannot move down.
    expect(
      document.body.querySelector("[aria-label='Edit The harbour at dusk']")
    ).not.toBeNull();
    expect(
      document.body.querySelector(
        "[aria-label='Delete scene The harbour at dusk']"
      )
    ).not.toBeNull();
    expect(
      document.body
        .querySelector("[aria-label='Move The harbour at dusk up']")
        ?.hasAttribute("disabled")
    ).toBe(true);
    expect(
      document.body
        .querySelector("[aria-label=\"Move The Harbour-master's offer up\"]")
        ?.hasAttribute("disabled")
    ).toBe(false);
    expect(
      document.body
        .querySelector("[aria-label=\"Move The Harbour-master's offer down\"]")
        ?.hasAttribute("disabled")
    ).toBe(true);

    // Each chapter offers its own Add scene.
    expect(
      document.body.querySelector("[aria-label='Add scene to Arrival']")
    ).not.toBeNull();
    expect(
      document.body.querySelector("[aria-label='Add scene to Story']")
    ).not.toBeNull();
  });

  it("opens the form on Add scene and saves the new scene at the end of its chapter", async () => {
    await renderStory();
    await clickButton("Add scene to Arrival");

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("Add scene");

    setFieldValue("Title", "The bell rings");
    setFieldValue("How it opens", "The bell starts up under the water.");
    setFieldValue("What's at stake", "Who reaches the bell first.");
    setFieldValue("What's meant to happen", "Orrin's men close in.");
    setFieldValue("If it goes well", "You silence the bell.");
    setFieldValue("If it goes badly", "The harbour wakes.");
    setFieldValue("If you skip it", "The bell keeps ringing.");
    setFieldValue("Notes", "Orrin knows about the bell.");
    await clickButton("Save");

    // A new scene is added, never written as an edit, and carries no
    // story position: the database appends it after the chapter's last
    // scene.
    expect(addAdventureScene).toHaveBeenCalledTimes(1);
    expect(saveAdventureScene).not.toHaveBeenCalled();
    const saved = addAdventureScene.mock.calls[0][0];
    expect(saved.playsetId).toBe("playset-1");
    expect(saved.chapterId).toBe("chapter-arrival");
    expect(saved).not.toHaveProperty("sortOrder");
    expect(typeof saved.sceneId).toBe("string");
    expect(saved.values).toEqual({
      title: "The bell rings",
      opening: "The bell starts up under the water.",
      stakes: "Who reaches the bell first.",
      intent: "Orrin's men close in.",
      winOutcome: "You silence the bell.",
      loseOutcome: "The harbour wakes.",
      skipOutcome: "The bell keeps ringing.",
      notes: "Orrin knows about the bell.",
    });
    // The form closed and the section reloaded its list.
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(listPlaysetChapters).toHaveBeenCalledTimes(2);
  });

  it("opens the form on Edit with that scene's fields and its chapter's choices, and saves under its own id", async () => {
    await renderStory();
    await clickButton("Edit The harbour at dusk");

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog!.textContent).toContain("Edit scene");
    expect((fieldByLabel("Title") as HTMLInputElement).value).toBe(
      "The harbour at dusk"
    );
    expect((fieldByLabel("Chapter") as HTMLSelectElement).value).toBe(
      "chapter-arrival"
    );
    expect((fieldByLabel("How it opens") as HTMLTextAreaElement).value).toBe(
      "Fog rolls over the quay."
    );

    setFieldValue("What's at stake", "Whether the ledger leaves at all.");
    await clickButton("Save");

    expect(saveAdventureScene).toHaveBeenCalledTimes(1);
    const saved = saveAdventureScene.mock.calls[0][0];
    expect(saved.sceneId).toBe("scene-harbour");
    // It sends neither a position nor the chapter it did not change: the
    // place it holds and the chapter it sits in are the database's, so a
    // co-creator's reorder or move stands.
    expect(saved).not.toHaveProperty("sortOrder");
    expect(saved).not.toHaveProperty("chapterId");
    expect(saved.values.stakes).toBe("Whether the ledger leaves at all.");
  });

  it("saves a scene moved to another chapter by naming that chapter and no position", async () => {
    listPlaysetChapters.mockResolvedValue([
      {
        chapter: chapterRow({
          id: "chapter-arrival",
          title: "Arrival",
          sort_order: 0,
        }),
        scenes: [
          sceneRow({
            id: "scene-harbour",
            chapter_id: "chapter-arrival",
            title: "The harbour at dusk",
            sort_order: 0,
          }),
        ],
      },
      {
        chapter: chapterRow({
          id: "chapter-story",
          title: "Story",
          sort_order: 1,
        }),
        scenes: [
          sceneRow({
            id: "scene-ledger",
            chapter_id: "chapter-story",
            title: "The sunken ledger",
            sort_order: 4,
          }),
        ],
      },
    ]);

    await renderStory();
    await clickButton("Edit The harbour at dusk");
    setFieldValue("Chapter", "chapter-story");
    await clickButton("Save");

    expect(saveAdventureScene).toHaveBeenCalledTimes(1);
    expect(saveAdventureScene.mock.calls[0][0]).toMatchObject({
      sceneId: "scene-harbour",
      chapterId: "chapter-story",
    });
    // The scene's new place is the database's to choose: the write
    // names the chapter, never a position read when the page loaded.
    expect(saveAdventureScene.mock.calls[0][0]).not.toHaveProperty(
      "sortOrder"
    );
    expect(listPlaysetChapters).toHaveBeenCalledTimes(2);
  });

  it("moves a scene with the arrows, writing its chapter's whole new order", async () => {
    await renderStory();
    await clickButton("Move The Harbour-master's offer up");

    expect(reorderAdventureScenes).toHaveBeenCalledTimes(1);
    expect(reorderAdventureScenes.mock.calls[0][0]).toEqual({
      playsetId: "playset-1",
      chapterId: "chapter-arrival",
      sceneIds: ["scene-offer", "scene-harbour"],
    });
    expect(sceneTitles(0)).toEqual([
      "The Harbour-master's offer",
      "The harbour at dusk",
    ]);

    // An edit after the move names no chapter and no position, so the
    // order the move wrote is the order that stays.
    await clickButton("Edit The Harbour-master's offer");
    await clickButton("Save");
    expect(saveAdventureScene.mock.calls[0][0]).toMatchObject({
      sceneId: "scene-offer",
    });
    expect(saveAdventureScene.mock.calls[0][0]).not.toHaveProperty(
      "chapterId"
    );
    expect(saveAdventureScene.mock.calls[0][0]).not.toHaveProperty(
      "sortOrder"
    );
  });

  it("says plainly that someone else changed the chapter's scenes when a move is refused, and reloads", async () => {
    reorderAdventureScenes.mockRejectedValueOnce(
      new ChangedElsewhereError(
        "Someone else changed this chapter's scenes. Reloaded the story."
      )
    );

    await renderStory();
    await clickButton("Move The Harbour-master's offer up");

    // The page's order is stale, so the section did not write it: it
    // says what happened in plain words and reloads.
    expect(document.body.textContent).toContain(
      "Someone else changed this chapter's scenes. Reloaded the story."
    );
    expect(listPlaysetChapters).toHaveBeenCalledTimes(2);
    expect(sceneTitles(0)).toEqual([
      "The harbour at dusk",
      "The Harbour-master's offer",
    ]);
  });

  it("asks before deleting a scene, naming it, and deletes only when confirmed", async () => {
    await renderStory();

    // Cancelling writes nothing.
    confirm.mockRejectedValueOnce(new Error("cancelled"));
    await clickButton("Delete scene The harbour at dusk");
    expect(confirm.mock.calls[0][0]).toMatchObject({
      title: 'Delete the scene "The harbour at dusk"?',
    });
    expect(deleteAdventureScene).not.toHaveBeenCalled();

    confirm.mockResolvedValueOnce(undefined);
    await clickButton("Delete scene The harbour at dusk");
    expect(deleteAdventureScene).toHaveBeenCalledTimes(1);
    expect(deleteAdventureScene.mock.calls[0][0]).toEqual({
      playsetId: "playset-1",
      sceneId: "scene-harbour",
    });
  });
});
