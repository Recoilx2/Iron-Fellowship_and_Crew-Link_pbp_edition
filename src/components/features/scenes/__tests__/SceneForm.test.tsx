/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import {
  SceneForm,
  type SceneChapterChoice,
  type SceneValues,
} from "components/features/scenes/SceneForm";

/**
 * Seam under test: the scene form at its public boundary (#839, spec
 * #708, user story 1). With its save adapter faked to fail once and
 * then succeed, the form keeps itself open with the generic message
 * and the reference it logged, and the save that follows carries the
 * same scene id -- so a retry after a lost reply updates that scene
 * instead of adding a second one. The form also saves under the
 * chapter the creator picks: staying in the scene's own chapter keeps
 * its place in the story, while another chapter takes it at that
 * chapter's end. What this misses: the adventure scene calls, the
 * database behind them, and the reloads (the Story section's own test
 * and the browser spec for adventure scenes).
 */

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();

const chapters: SceneChapterChoice[] = [
  { id: "chapter-arrival", title: "Arrival", nextSortOrder: 1 },
  { id: "chapter-story", title: "Story", nextSortOrder: 2 },
];

/** The scene the form edits: every field filled, as a scene is. */
function sceneValues(overrides: Partial<SceneValues> = {}): SceneValues {
  return {
    chapterId: "chapter-arrival",
    sortOrder: 0,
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

  it("keeps the scene form open with the generic message and its reference, then saves again under the same id", async () => {
    const save = vi.fn();
    save.mockRejectedValueOnce(new Error("the reply was lost"));
    const remove = vi.fn();
    const onSaved = vi.fn();
    const onCancel = vi.fn();
    const scene = sceneValues();

    await render(
      <SceneForm
        scene={scene}
        chapters={chapters}
        adapter={{ save, delete: remove }}
        onSaved={onSaved}
        onCancel={onCancel}
      />
    );

    await clickButton(document.body, "Save");

    // The first save carried the scene as typed, under an id the form
    // picked when it opened and in the chapter it opened in.
    expect(save).toHaveBeenCalledTimes(1);
    const firstSave = save.mock.calls[0][0];
    expect(typeof firstSave.id).toBe("string");
    expect({ ...firstSave, id: undefined }).toEqual({
      ...scene,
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
    save.mockResolvedValueOnce(undefined);
    setFieldValue("What's at stake", "Whether the ledger leaves at all.");
    await clickButton(document.body, "Save");

    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1][0]).toEqual({
      ...scene,
      id: firstSave.id,
      stakes: "Whether the ledger leaves at all.",
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
    // Nothing was deleted on the way.
    expect(remove).not.toHaveBeenCalled();
  });

  it("refuses a scene with no title without calling the save adapter", async () => {
    const save = vi.fn();
    const onSaved = vi.fn();

    await render(
      <SceneForm
        scene={sceneValues()}
        chapters={chapters}
        adapter={{ save, delete: vi.fn() }}
        onSaved={onSaved}
        onCancel={vi.fn()}
      />
    );

    setFieldValue("Title", "   ");
    await clickButton(document.body, "Save");

    expect(save).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(alertText()).toBe("A scene needs a title.");
  });

  it("keeps the scene's place when its chapter stays, and takes another chapter's end when it changes", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const scene = sceneValues({ sortOrder: 1 });

    await render(
      <SceneForm
        scene={scene}
        chapters={chapters}
        adapter={{ save, delete: vi.fn() }}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    // The chapter it already sits in: unchanged, it keeps its place.
    await clickButton(document.body, "Save");
    expect(save.mock.calls[0][0]).toMatchObject({
      chapterId: "chapter-arrival",
      sortOrder: 1,
    });

    // Another chapter: it goes to the end of that one.
    setFieldValue("Chapter", "chapter-story");
    await clickButton(document.body, "Save");
    expect(save.mock.calls[1][0]).toMatchObject({
      chapterId: "chapter-story",
      sortOrder: 2,
    });

    // Back to its own chapter: its own place again.
    setFieldValue("Chapter", "chapter-arrival");
    await clickButton(document.body, "Save");
    expect(save.mock.calls[2][0]).toMatchObject({
      chapterId: "chapter-arrival",
      sortOrder: 1,
    });
  });

  it("opens on the scene's own chapter and shows every field it holds", async () => {
    await render(
      <SceneForm
        scene={sceneValues({ notes: "Orrin lies about the tide." })}
        chapters={chapters}
        adapter={{ save: vi.fn(), delete: vi.fn() }}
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
    expect(
      (fieldByLabel("If you skip it") as HTMLTextAreaElement).value
    ).toBe("Cut to the boat.");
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
