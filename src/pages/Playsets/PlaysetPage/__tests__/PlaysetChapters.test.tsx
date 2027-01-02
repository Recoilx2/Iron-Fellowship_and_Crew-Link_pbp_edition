/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";

/**
 * Seam under test: the chapter form and the Story section's chapter
 * controls (#884) at their public boundaries. With its save adapter
 * faked to fail once and then succeed, the form keeps itself open
 * with the generic message and the reference it logged, and the save
 * that follows carries the same chapter id -- so a retry after a
 * lost reply updates the chapter instead of adding a second one. The
 * Story section lists its chapters, opens the form on Add chapter
 * and Edit, moves a chapter through the story order and asks before
 * deleting it, naming the scenes that go with it. What this misses:
 * the adventure chapter calls and the database behind them, and the
 * reloads (the browser spec for adventure chapters).
 */

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();

const listPlaysetChapters = vi.hoisted(() => vi.fn());
const addAdventureChapter = vi.hoisted(() => vi.fn());
const saveAdventureChapter = vi.hoisted(() => vi.fn());
const reorderAdventureChapters = vi.hoisted(() => vi.fn());
const deleteAdventureChapter = vi.hoisted(() => vi.fn());
const confirm = vi.hoisted(() => vi.fn());

vi.mock("api-calls/playsets/listPlaysetChapters", () => ({
  listPlaysetChapters,
}));
vi.mock("api-calls/playsets/adventureChapters", () => ({
  addAdventureChapter,
  saveAdventureChapter,
  reorderAdventureChapters,
  deleteAdventureChapter,
}));
vi.mock("material-ui-confirm", () => ({
  useConfirm: () => confirm,
}));
vi.mock("components/shared/MarkdownRenderer", () => ({
  MarkdownRenderer: (props: { markdown: string }) => (
    <div>{props.markdown}</div>
  ),
}));

import { ChapterForm } from "components/features/chapters/ChapterForm";
import { ChangedElsewhereError, EditedElsewhereError } from "functions/concurrentEdits";
import { PlaysetStory } from "../PlaysetStory";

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

function sceneRow(id: string, chapterId: string, title: string, order: number) {
  return {
    id,
    playset_id: "playset-1",
    chapter_id: chapterId,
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
    sort_order: order,
    created_at: "2027-01-01T00:00:00.000Z",
    updated_at: "2027-01-01T00:00:00.000Z",
  };
}

describe("the chapter form and the Story section's chapters (#884)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    confirm.mockResolvedValue(undefined);
    listPlaysetChapters.mockResolvedValue([]);
    addAdventureChapter.mockResolvedValue(undefined);
    saveAdventureChapter.mockResolvedValue(undefined);
    reorderAdventureChapters.mockResolvedValue(undefined);
    deleteAdventureChapter.mockResolvedValue(undefined);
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

  async function render(ui: React.ReactElement) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(<ThemeProvider theme={theme}>{ui}</ThemeProvider>);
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
      : (match.parentElement?.querySelector("input, textarea") ?? null);
  }

  function setFieldValue(label: string, value: string) {
    const field = fieldByLabel(label);
    if (!field) throw new Error(`field ${label} not found`);
    const proto =
      field.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }

  async function clickButton(scope: HTMLElement, name: string) {
    const button =
      [...scope.querySelectorAll("button")].find(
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

  function alertText(): string {
    const alert = document.body.querySelector('[role="alert"]');
    return (alert?.textContent ?? "").trim();
  }

  it("keeps the chapter form open with the generic message and its reference, then saves again under the same id", async () => {
    const add = vi.fn();
    add.mockRejectedValueOnce(new Error("the reply was lost"));
    const onSaved = vi.fn();
    const onCancel = vi.fn();

    await render(
      <ChapterForm
        title={"Add chapter"}
        chapter={{ title: "Arrival", summary: "The party wades ashore." }}
        adapter={{ add, save: vi.fn() }}
        onSaved={onSaved}
        onCancel={onCancel}
      />
    );

    await clickButton(document.body, "Save");

    // The first save carried the chapter as typed, under an id the
    // form picked when it opened: a new chapter is added, never
    // written as an edit of a row that may not be there.
    expect(add).toHaveBeenCalledTimes(1);
    const firstSave = add.mock.calls[0][0];
    expect(typeof firstSave.id).toBe("string");
    expect({ ...firstSave, id: undefined }).toEqual({
      id: undefined,
      title: "Arrival",
      summary: "The party wades ashore.",
    });
    // A failure keeps the form open, its fields as typed, showing the
    // generic message and the reference the failure logged.
    expect(onSaved).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(alertText()).toMatch(
      /^Failed to save the chapter\. \(ref: [A-Z0-9]{6}\)$/
    );
    expect((fieldByLabel("Title") as HTMLInputElement).value).toBe("Arrival");

    // Saving again after the lost reply sends the same chapter id, so
    // the chapter is updated rather than added a second time.
    add.mockResolvedValueOnce(undefined);
    setFieldValue("Summary", "The party wades ashore at dawn.");
    await clickButton(document.body, "Save");

    expect(add).toHaveBeenCalledTimes(2);
    expect(add.mock.calls[1][0]).toEqual({
      id: firstSave.id,
      title: "Arrival",
      summary: "The party wades ashore at dawn.",
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("says plainly when the chapter it edits was deleted by someone else, keeping what was typed", async () => {
    const save = vi.fn();
    save.mockRejectedValueOnce(
      new EditedElsewhereError("This chapter was deleted by someone else.")
    );
    const onSaved = vi.fn();

    await render(
      <ChapterForm
        title={"Edit Low Tide"}
        chapter={{
          id: "chapter-low",
          title: "Low Tide",
          summary: "The sea gives up what it took.",
        }}
        adapter={{ add: vi.fn(), save }}
        onSaved={onSaved}
        onCancel={vi.fn()}
      />
    );

    setFieldValue("Summary", "The sea keeps what it took.");
    await clickButton(document.body, "Save");

    // It saved as an edit, and the plain sentence -- not the generic
    // failure line -- says the chapter is gone.
    expect(save).toHaveBeenCalledTimes(1);
    expect(alertText()).toBe("This chapter was deleted by someone else.");
    expect(onSaved).not.toHaveBeenCalled();
    // Nothing typed is lost.
    expect((fieldByLabel("Summary") as HTMLTextAreaElement).value).toBe(
      "The sea keeps what it took."
    );
  });

  it("refuses a chapter with no title without calling the save adapter", async () => {
    const add = vi.fn();
    const onSaved = vi.fn();

    await render(
      <ChapterForm
        title={"Add chapter"}
        chapter={{ id: "chapter-2", title: "Arrival", summary: "" }}
        adapter={{ add, save: vi.fn() }}
        onSaved={onSaved}
        onCancel={vi.fn()}
      />
    );

    setFieldValue("Title", "   ");
    await clickButton(document.body, "Save");

    expect(add).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(alertText()).toBe("A chapter needs a title.");
  });

  it("lists the chapters with their scenes and their edit, move and delete controls", async () => {
    listPlaysetChapters.mockResolvedValue([
      {
        chapter: chapterRow({
          id: "chapter-low",
          title: "Low Tide",
          summary: "The sea gives up what it took.",
          sort_order: 0,
        }),
        scenes: [sceneRow("scene-1", "chapter-low", "The tide floods", 0)],
      },
      {
        chapter: chapterRow({
          id: "chapter-keeps",
          title: "What the Water Keeps",
          sort_order: 1,
        }),
        scenes: [],
      },
    ]);

    await render(<PlaysetStory playsetId={"playset-1"} />);

    const panels = [...document.body.querySelectorAll("section")];
    expect(panels.map((panel) => panel.getAttribute("aria-label"))).toEqual([
      "Chapter 1: Low Tide",
      "Chapter 2: What the Water Keeps",
    ]);
    expect(panels[0].textContent).toContain("The sea gives up what it took.");
    expect(panels[0].querySelector("h4")?.textContent).toBe("The tide floods");

    // Edit, the arrows and Delete sit on every chapter's title row;
    // the first chapter cannot move up and the last cannot move down.
    for (const title of ["Low Tide", "What the Water Keeps"]) {
      expect(
        document.body.querySelector(`[aria-label='Edit ${title}']`)
      ).not.toBeNull();
      expect(
        document.body.querySelector(`[aria-label='Delete chapter ${title}']`)
      ).not.toBeNull();
    }
    expect(
      document.body
        .querySelector("[aria-label='Move Low Tide up']")
        ?.hasAttribute("disabled")
    ).toBe(true);
    expect(
      document.body
        .querySelector("[aria-label='Move What the Water Keeps down']")
        ?.hasAttribute("disabled")
    ).toBe(true);
    expect(
      document.body
        .querySelector("[aria-label='Move Low Tide down']")
        ?.hasAttribute("disabled")
    ).toBe(false);

    // Add chapter is the story's own action, under the last chapter.
    expect(
      [...document.body.querySelectorAll("button")].some(
        (button) => (button.textContent ?? "").trim() === "Add chapter"
      )
    ).toBe(true);
  });

  it("opens the form on Add chapter and adds the new chapter without a story position of its own", async () => {
    listPlaysetChapters.mockResolvedValue([
      {
        chapter: chapterRow({
          id: "chapter-low",
          title: "Low Tide",
          sort_order: 3,
        }),
        scenes: [],
      },
    ]);

    await render(<PlaysetStory playsetId={"playset-1"} />);
    await clickButton(document.body, "Add chapter");

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("Add chapter");
    setFieldValue("Title", "Arrival");
    setFieldValue("Summary", "The party wades ashore.");
    await clickButton(document.body, "Save");

    // A new chapter is added, never written as an edit: the database
    // appends it after the last one, so no position is sent.
    expect(addAdventureChapter).toHaveBeenCalledTimes(1);
    expect(saveAdventureChapter).not.toHaveBeenCalled();
    const saved = addAdventureChapter.mock.calls[0][0];
    expect(saved.playsetId).toBe("playset-1");
    expect(saved.title).toBe("Arrival");
    expect(saved.summary).toBe("The party wades ashore.");
    expect(typeof saved.chapterId).toBe("string");
    // The form closed and the section reloaded its list.
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(listPlaysetChapters).toHaveBeenCalledTimes(2);
  });

  it("opens the form on Edit with that chapter's fields and saves under its own id", async () => {
    listPlaysetChapters.mockResolvedValue([
      {
        chapter: chapterRow({
          id: "chapter-low",
          title: "Low Tide",
          summary: "The sea gives up what it took.",
          sort_order: 0,
        }),
        scenes: [],
      },
    ]);

    await render(<PlaysetStory playsetId={"playset-1"} />);
    await clickButton(document.body, "Edit Low Tide");

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog!.textContent).toContain("Edit Low Tide");
    expect((fieldByLabel("Title") as HTMLInputElement).value).toBe("Low Tide");
    expect((fieldByLabel("Summary") as HTMLTextAreaElement).value).toBe(
      "The sea gives up what it took."
    );

    setFieldValue("Summary", "The sea keeps what it took.");
    await clickButton(document.body, "Save");

    expect(saveAdventureChapter).toHaveBeenCalledTimes(1);
    expect(saveAdventureChapter.mock.calls[0][0]).toEqual({
      playsetId: "playset-1",
      chapterId: "chapter-low",
      title: "Low Tide",
      summary: "The sea keeps what it took.",
    });
  });

  it("moves a chapter with the arrows, writing the whole new order", async () => {
    listPlaysetChapters.mockResolvedValue([
      {
        chapter: chapterRow({ id: "chapter-low", title: "Low Tide", sort_order: 0 }),
        scenes: [],
      },
      {
        chapter: chapterRow({
          id: "chapter-keeps",
          title: "What the Water Keeps",
          sort_order: 1,
        }),
        scenes: [],
      },
    ]);

    await render(<PlaysetStory playsetId={"playset-1"} />);
    await clickButton(document.body, "Move What the Water Keeps up");

    expect(reorderAdventureChapters).toHaveBeenCalledTimes(1);
    expect(reorderAdventureChapters.mock.calls[0][0]).toEqual({
      playsetId: "playset-1",
      chapterIds: ["chapter-keeps", "chapter-low"],
    });
    const panels = [...document.body.querySelectorAll("section")];
    expect(panels.map((panel) => panel.getAttribute("aria-label"))).toEqual([
      "Chapter 1: What the Water Keeps",
      "Chapter 2: Low Tide",
    ]);

    // Editing after the move saves that chapter's own id; it sends no
    // position, so the order the move wrote stands.
    await clickButton(document.body, "Edit What the Water Keeps");
    await clickButton(document.body, "Save");
    expect(saveAdventureChapter.mock.calls[0][0]).toEqual({
      playsetId: "playset-1",
      chapterId: "chapter-keeps",
      title: "What the Water Keeps",
      summary: "",
    });
  });

  it("says plainly that someone else changed the chapters when a move is refused, and reloads", async () => {
    listPlaysetChapters.mockResolvedValue([
      {
        chapter: chapterRow({ id: "chapter-low", title: "Low Tide", sort_order: 0 }),
        scenes: [],
      },
      {
        chapter: chapterRow({
          id: "chapter-keeps",
          title: "What the Water Keeps",
          sort_order: 1,
        }),
        scenes: [],
      },
    ]);
    reorderAdventureChapters.mockRejectedValueOnce(
      new ChangedElsewhereError(
        "Someone else changed the story's chapters. Reloaded the story."
      )
    );

    await render(<PlaysetStory playsetId={"playset-1"} />);
    await clickButton(document.body, "Move What the Water Keeps up");

    // The order the page held is stale, so the section did not take
    // it: it says what happened in plain words and reloads.
    expect(document.body.textContent).toContain(
      "Someone else changed the story's chapters. Reloaded the story."
    );
    expect(listPlaysetChapters).toHaveBeenCalledTimes(2);
    const panels = [...document.body.querySelectorAll("section")];
    expect(panels.map((panel) => panel.getAttribute("aria-label"))).toEqual([
      "Chapter 1: Low Tide",
      "Chapter 2: What the Water Keeps",
    ]);
  });

  it("asks before deleting, naming the chapter and its scenes, and deletes only when confirmed", async () => {
    listPlaysetChapters.mockResolvedValue([
      {
        chapter: chapterRow({ id: "chapter-low", title: "Low Tide", sort_order: 0 }),
        scenes: [
          sceneRow("scene-1", "chapter-low", "The tide floods", 0),
          sceneRow("scene-2", "chapter-low", "The lights go out", 1),
        ],
      },
    ]);

    await render(<PlaysetStory playsetId={"playset-1"} />);

    // Cancelling writes nothing.
    confirm.mockRejectedValueOnce(new Error("cancelled"));
    await clickButton(document.body, "Delete chapter Low Tide");
    expect(confirm.mock.calls[0][0]).toMatchObject({
      title: 'Delete the chapter "Low Tide" and its 2 scenes?',
    });
    expect(deleteAdventureChapter).not.toHaveBeenCalled();

    confirm.mockResolvedValueOnce(undefined);
    await clickButton(document.body, "Delete chapter Low Tide");
    expect(deleteAdventureChapter).toHaveBeenCalledTimes(1);
    expect(deleteAdventureChapter.mock.calls[0][0]).toEqual({
      playsetId: "playset-1",
      chapterId: "chapter-low",
    });
  });
});
