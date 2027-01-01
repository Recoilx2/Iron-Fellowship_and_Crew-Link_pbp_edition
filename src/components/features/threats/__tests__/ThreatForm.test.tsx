/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import {
  ThreatForm,
  type ThreatSaveAdapter,
  type ThreatValues,
} from "../ThreatForm";

// Seam under test: the threat form's public boundary (#840) -- the one
// form the adventure page opens for a threat and a campaign's copy
// reuses, driven by the save adapter its host supplies. It shows the
// name, the rank (dangerous by default), what players see, the goal,
// what happens when the track fills, the notes, the starting menace in
// boxes of a ten-box track and the "Revealed when a campaign starts"
// switch (off by default), and it saves through the adapter under an
// id it picked when it opened, so a retry after a lost or failed save
// updates that one threat instead of adding a second. On a failed save
// it stays open, keeps every field and shows the generic failure
// wording with its ref. What this misses: the adventure page hosting
// it, the database writing the threat (the browser spec and the save
// function's live test).

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();
const THREAT_ID = "22222222-2222-4222-8222-222222222222";

const drownedChoir: ThreatValues = {
  id: THREAT_ID,
  name: "The Drowned Choir",
  rank: "formidable",
  description: "A choir under the tide, singing the bell awake.",
  goal: "Ring the bell at the spring tide",
  whenFull: "The sea takes the high town too.",
  notes: "It answers to the drowned abbot.",
  menaceTicks: 4,
  sharedWithPlayers: true,
};

describe("ThreatForm (#840)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
  });

  function renderForm(props: {
    threat?: ThreatValues;
    save: ThreatSaveAdapter["save"];
    title?: string;
    onSaved?: () => void;
  }) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ThreatForm
            {...(props.threat ? { threat: props.threat } : {})}
            adapter={{ save: props.save }}
            title={props.title ?? "Add threat"}
            onSaved={props.onSaved}
            onCancel={vi.fn()}
          />
        </ThemeProvider>
      );
    });
    // The form renders in the shared form frame's dialog, a portal on
    // the body rather than inside this container.
    return document.body;
  }

  function fieldByLabel(view: HTMLElement, label: string): HTMLElement | null {
    const labels = [...view.querySelectorAll("label")];
    const match = labels.find((l) => l.textContent === label);
    if (!match) return null;
    const id = match.htmlFor;
    return id
      ? view.querySelector(`[id='${id}']`)
      : (match.parentElement?.querySelector("input, textarea, select") ?? null);
  }

  function fieldValue(view: HTMLElement, label: string): string {
    const field = fieldByLabel(view, label) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
      | null;
    if (!field) throw new Error(`field "${label}" not found`);
    return field.value;
  }

  function setFieldValue(view: HTMLElement, label: string, value: string) {
    const field = fieldByLabel(view, label);
    if (!field) throw new Error(`field "${label}" not found`);
    const proto =
      field.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : field.tagName === "SELECT"
          ? HTMLSelectElement.prototype
          : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(field, value);
    act(() => {
      field.dispatchEvent(
        new Event(field.tagName === "SELECT" ? "change" : "input", {
          bubbles: true,
        })
      );
    });
  }

  async function clickSave(view: HTMLElement) {
    const save = [...view.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Save"
    );
    if (!save) throw new Error('"Save" button not found');
    act(() => {
      save.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function switchInput(view: HTMLElement): HTMLInputElement | null {
    return view.querySelector<HTMLInputElement>('input[type="checkbox"]');
  }

  it("opens a new threat with dangerous, no boxes filled and the reveal switch off, every field shown", () => {
    const view = renderForm({ save: vi.fn(async () => undefined) });

    for (const label of [
      "Name",
      "Rank",
      "What players see",
      "Goal",
      "When the track fills",
      "Notes",
      "Starting menace",
    ]) {
      expect(fieldByLabel(view, label), label).not.toBeNull();
      expect(fieldValue(view, label), label).toBe(
        label === "Rank" ? "dangerous" : label === "Starting menace" ? "0" : ""
      );
    }
    const ranks = [
      ...(fieldByLabel(view, "Rank") as HTMLSelectElement).querySelectorAll(
        "option"
      ),
    ].map((option) => option.value);
    expect(ranks).toEqual([
      "troublesome",
      "dangerous",
      "formidable",
      "extreme",
      "epic",
    ]);
    // The starting menace is chosen in boxes of a ten-box track.
    const boxes = [
      ...fieldByLabel(view, "Starting menace")!.querySelectorAll("option"),
    ].map((option) => option.value);
    expect(boxes).toEqual([
      "0",
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
      "10",
    ]);
    expect(view.textContent).toContain("Revealed when a campaign starts");
    expect(view.textContent).toContain("Leave it off to reveal it during play.");
    expect(switchInput(view)?.checked).toBe(false);
  });

  it("saves a new threat through the adapter under an id it picked, with every field", async () => {
    const save = vi.fn(async (draft: ThreatValues & { id: string }) => {
      void draft;
    });
    const onSaved = vi.fn();
    const view = renderForm({ save, onSaved });

    setFieldValue(view, "Name", "The Drowned Choir");
    setFieldValue(view, "Rank", "formidable");
    setFieldValue(
      view,
      "What players see",
      "A choir under the tide, singing the bell awake."
    );
    setFieldValue(view, "Goal", "Ring the bell at the spring tide");
    setFieldValue(view, "When the track fills", "The sea takes the high town too.");
    setFieldValue(view, "Notes", "It answers to the drowned abbot.");
    // One box of the ten-box track.
    setFieldValue(view, "Starting menace", "1");
    act(() => {
      switchInput(view)!.click();
    });

    await clickSave(view);

    expect(save).toHaveBeenCalledTimes(1);
    const draft = save.mock.calls[0][0] as ThreatValues & { id: string };
    expect(draft.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
    expect(draft).toEqual({
      id: draft.id,
      name: "The Drowned Choir",
      rank: "formidable",
      description: "A choir under the tide, singing the bell awake.",
      goal: "Ring the bell at the spring tide",
      whenFull: "The sea takes the high town too.",
      notes: "It answers to the drowned abbot.",
      menaceTicks: 4,
      sharedWithPlayers: true,
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("keeps every field and the same id when the save fails, showing the generic message with a ref, then saves on retry", async () => {
    const save = vi.fn(
      async (draft: ThreatValues & { id: string }) => {
        void draft;
      }
    );
    save
      .mockRejectedValueOnce(new Error("connection to db-internal-7 refused"))
      .mockResolvedValueOnce(undefined);
    const onSaved = vi.fn();
    const view = renderForm({ save, onSaved });

    setFieldValue(view, "Name", "The Drowned Choir");
    setFieldValue(view, "Rank", "formidable");
    setFieldValue(view, "Goal", "Ring the bell at the spring tide");

    await clickSave(view);

    const message = view.textContent ?? "";
    expect(message).toContain("The threat could not be saved.");
    expect(message).toMatch(/\(ref: [A-Z0-9]{6}\)/);
    // The database's own wording never reaches the screen.
    expect(message).not.toContain("db-internal-7");
    expect(onSaved).not.toHaveBeenCalled();
    expect(fieldValue(view, "Name")).toBe("The Drowned Choir");
    expect(fieldValue(view, "Rank")).toBe("formidable");
    expect(fieldValue(view, "Goal")).toBe("Ring the bell at the spring tide");

    await clickSave(view);

    expect(save).toHaveBeenCalledTimes(2);
    const firstId = (save.mock.calls[0][0] as { id: string }).id;
    const secondId = (save.mock.calls[1][0] as { id: string }).id;
    expect(secondId).toBe(firstId);
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("opens a saved threat with its own fields and saves it under its own id", async () => {
    const save = vi.fn(async () => undefined);
    const view = renderForm({
      threat: drownedChoir,
      save,
      title: "Edit The Drowned Choir",
    });

    expect(fieldValue(view, "Name")).toBe("The Drowned Choir");
    expect(fieldValue(view, "Rank")).toBe("formidable");
    expect(fieldValue(view, "What players see")).toBe(
      "A choir under the tide, singing the bell awake."
    );
    expect(fieldValue(view, "Goal")).toBe("Ring the bell at the spring tide");
    expect(fieldValue(view, "When the track fills")).toBe(
      "The sea takes the high town too."
    );
    expect(fieldValue(view, "Notes")).toBe("It answers to the drowned abbot.");
    // Four ticks is one filled box of the ten-box track.
    expect(fieldValue(view, "Starting menace")).toBe("1");
    expect(switchInput(view)?.checked).toBe(true);

    setFieldValue(view, "Name", "The Drowned Choir of the Deep");
    await clickSave(view);

    expect(save).toHaveBeenCalledWith({
      ...drownedChoir,
      name: "The Drowned Choir of the Deep",
      menaceTicks: 4,
    });
  });

  it("does not save a threat without a name, and says why", async () => {
    const save = vi.fn(async () => undefined);
    const view = renderForm({ save });

    await clickSave(view);

    expect(save).not.toHaveBeenCalled();
    expect(view.textContent).toContain("A threat needs a name.");
  });
});
