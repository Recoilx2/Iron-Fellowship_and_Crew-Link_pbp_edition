/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import {
  SceneForm,
  type SceneChapterChoice,
  type SceneFormAdapter,
  type SceneValues,
} from "components/features/scenes/SceneForm";
import { EditedElsewhereError } from "functions/concurrentEdits";

/**
 * Seam under test: the scene form at its public boundary (#839, spec
 * #708, user story 1). With its adapters faked to fail once and then
 * succeed, the form keeps itself open with the generic message and the
 * reference it logged, and the write that follows carries the same
 * scene id -- so a retry after a lost reply updates that scene instead
 * of adding a second one. A scene being made is added and one opened
 * from the story is saved as an edit; neither carries a story position,
 * so a reorder by someone else is never overwritten, and an edit sends
 * its chapter only when the creator chose another one, so a move by
 * someone else is never undone. A save that finds the scene gone says
 * so plainly and keeps every field as typed. What this misses: the
 * adventure scene calls, the database behind them, and the reloads (the
 * Story section's own test and the browser spec for adventure scenes).
 */

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();

const chapters: SceneChapterChoice[] = [
  { id: "chapter-arrival", title: "Arrival" },
  { id: "chapter-story", title: "Story" },
];

/** The scene the form edits: every field filled, as a scene is. */
function sceneValues(overrides: Partial<SceneValues> = {}): SceneValues {
  return {
    chapterId: "chapter-arrival",
    title: "The harbour at dusk",
    opening: "Fog rolls over the quay. Orrin counts silver.",
    stakes: "Whether the ledger leaves the harbour.",
    intent: "Orrin offers coin and mentions a deadline.",
    winOutcome: "You take the job on good terms.",
    loseOutcome: "Orrin knows you are suspicious.",
    skipOutcome: "Cut to the boat.",
    notes: "",
    ...overrides,
  };
}

/** An adapter whose three writes are separate fakes. */
function adapterOf(): {
  adapter: SceneFormAdapter;
  add: ReturnType<typeof vi.fn>;
  save: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
} {
  const add = vi.fn().mockResolvedValue(undefined);
  const save = vi.fn().mockResolvedValue(undefined);
  const remove = vi.fn().mockResolvedValue(undefined);
  return { adapter: { add, save, delete: remove }, add, save, remove };
}

describe("the scene form (#839)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    vi.clearAllMocks();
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

  it("keeps a new scene's form open with the generic message and its reference, then adds again under the same id", async () => {
    const { adapter, add, save } = adapterOf();
    add.mockRejectedValueOnce(new Error("the reply was lost"));
    const onSaved = vi.fn();
    const onCancel = vi.fn();

    await render(
      <SceneForm
        scene={sceneValues()}
        chapters={chapters}
        adapter={adapter}
        onSaved={onSaved}
        onCancel={onCancel}
      />
    );

    await clickButton(document.body, "Save");

    // A scene being made is added, under an id the form picked when it
    // opened and in the chapter it opened in. It carries no position:
    // the database appends it.
    expect(add).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    const firstWrite = add.mock.calls[0][0];
    expect(typeof firstWrite.id).toBe("string");
    expect({ ...firstWrite, id: undefined }).toEqual({
      ...sceneValues(),
      id: undefined,
    });
    // A failure keeps the form open, its fields as typed, showing the
    // generic message and the reference the failure logged.
    expect(onSaved).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    expect(alertText()).toMatch(
      /^Failed to save the scene\. \(ref: [A-Z0-9]{6}\)$/
    );
    expect(
      (fieldByLabel("What's at stake") as HTMLTextAreaElement).value
    ).toBe("Whether the ledger leaves the harbour.");

    // Saving again after the lost reply sends the same scene id, so
    // the scene is updated rather than added a second time.
    add.mockResolvedValueOnce(undefined);
    setFieldValue("What's at stake", "Whether the ledger leaves at all.");
    await clickButton(document.body, "Save");

    expect(add).toHaveBeenCalledTimes(2);
    expect(add.mock.calls[1][0]).toEqual({
      ...sceneValues(),
      id: firstWrite.id,
      stakes: "Whether the ledger leaves at all.",
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("saves an edit of the scene it opened, writing its content and its chapter and no position", async () => {
    const { adapter, add, save } = adapterOf();

    await render(
      <SceneForm
        scene={sceneValues({ id: "scene-harbour" })}
        chapters={chapters}
        adapter={adapter}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    // Its own chapter: the write carries the fields and no chapter, so
    // a co-creator's move of this scene is not undone.
    await clickButton(document.body, "Save");
    expect(save).toHaveBeenCalledTimes(1);
    expect(add).not.toHaveBeenCalled();
    expect(save.mock.calls[0][0]).toEqual({
      id: "scene-harbour",
      title: "The harbour at dusk",
      opening: "Fog rolls over the quay. Orrin counts silver.",
      stakes: "Whether the ledger leaves the harbour.",
      intent: "Orrin offers coin and mentions a deadline.",
      winOutcome: "You take the job on good terms.",
      loseOutcome: "Orrin knows you are suspicious.",
      skipOutcome: "Cut to the boat.",
      notes: "",
    });
    // Neither a story position nor an untouched chapter travels with
    // the write.
    expect(save.mock.calls[0][0]).not.toHaveProperty("sortOrder");
    expect(save.mock.calls[0][0]).not.toHaveProperty("chapterId");

    // Another chapter: the write names that chapter, and still no
    // position -- the database puts the scene at that chapter's end.
    setFieldValue("Chapter", "chapter-story");
    await clickButton(document.body, "Save");
    expect(save.mock.calls[1][0]).toMatchObject({
      id: "scene-harbour",
      chapterId: "chapter-story",
    });
    expect(save.mock.calls[1][0]).not.toHaveProperty("sortOrder");  });

  it("says plainly that the scene was deleted by someone else, keeping every field as typed", async () => {
    const { adapter, save, remove } = adapterOf();
    save.mockRejectedValueOnce(
      new EditedElsewhereError("This scene was deleted by someone else.")
    );
    const onSaved = vi.fn();

    await render(
      <SceneForm
        scene={sceneValues({ id: "scene-harbour" })}
        chapters={chapters}
        adapter={adapter}
        onSaved={onSaved}
        onCancel={vi.fn()}
      />
    );

    setFieldValue("What's at stake", "Whether the ledger leaves at all.");
    setFieldValue("Notes", "Orrin lies about the tide.");
    await clickButton(document.body, "Save");

    // The plain sentence, not the generic failure line with a
    // reference: the creator needs to know why it did not save.
    expect(alertText()).toBe("This scene was deleted by someone else.");
    expect(onSaved).not.toHaveBeenCalled();
    // Nothing typed is lost, and nothing was re-created.
    expect(
      (fieldByLabel("What's at stake") as HTMLTextAreaElement).value
    ).toBe("Whether the ledger leaves at all.");
    expect((fieldByLabel("Notes") as HTMLTextAreaElement).value).toBe(
      "Orrin lies about the tide."
    );
    expect(remove).not.toHaveBeenCalled();
  });

  it("refuses a scene with no title without calling the save adapter", async () => {
    const { adapter, add, save } = adapterOf();
    const onSaved = vi.fn();

    await render(
      <SceneForm
        scene={sceneValues({ id: "scene-harbour" })}
        chapters={chapters}
        adapter={adapter}
        onSaved={onSaved}
        onCancel={vi.fn()}
      />
    );

    setFieldValue("Title", "   ");
    await clickButton(document.body, "Save");

    expect(add).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(alertText()).toBe("A scene needs a title.");
  });

  it("opens on the scene's own chapter and shows every field it holds", async () => {
    const { adapter } = adapterOf();

    await render(
      <SceneForm
        scene={sceneValues({
          id: "scene-harbour",
          notes: "Orrin lies about the tide.",
        })}
        chapters={chapters}
        adapter={adapter}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect((fieldByLabel("Title") as HTMLInputElement).value).toBe(
      "The harbour at dusk"
    );
    expect((fieldByLabel("Chapter") as HTMLSelectElement).value).toBe(
      "chapter-arrival"
    );
    expect(
      (fieldByLabel("How it opens") as HTMLTextAreaElement).value
    ).toBe("Fog rolls over the quay. Orrin counts silver.");
    expect((fieldByLabel("What's at stake") as HTMLTextAreaElement).value).toBe(
      "Whether the ledger leaves the harbour."
    );
    expect(
      (fieldByLabel("What's meant to happen") as HTMLTextAreaElement).value
    ).toBe("Orrin offers coin and mentions a deadline.");
    expect(
      (fieldByLabel("If it goes well") as HTMLTextAreaElement).value
    ).toBe("You take the job on good terms.");
    expect(
      (fieldByLabel("If it goes badly") as HTMLTextAreaElement).value
    ).toBe("Orrin knows you are suspicious.");
    expect((fieldByLabel("If you skip it") as HTMLTextAreaElement).value).toBe(
      "Cut to the boat."
    );
    expect((fieldByLabel("Notes") as HTMLTextAreaElement).value).toBe(
      "Orrin lies about the tide."
    );
    // The chapter's choices are the adventure's chapters, in order.
    const options = [...document.body.querySelectorAll("option")].map(
      (option) => option.textContent
    );
    expect(options).toEqual(["Arrival", "Story"]);
  });
});
