/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { PlaysetProposalEditForm } from "../PlaysetProposalEditForm";
import type { PlaysetProposal } from "../../../../../supabase/functions/shared/playsetProposals";

// Seam under test: the playset proposal edit form (#381, #489) at its
// public boundary -- given a checked proposal, its fields, saving
// validates the edited version with the shared shape check (#378 and
// the range check it carries): a missing name, a random table's gap,
// an empty plot step title or introduction text is refused naming
// the problem and nothing is saved; a sound edit (a gap fixed) is
// handed to the host exactly as entered. What this misses: the card
// hosting the form, the save call and the database rules (the card
// test, the builder client tests and proposalEdits.live.test.ts).

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();

describe("PlaysetProposalEditForm", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function renderForm(
    proposal: PlaysetProposal,
    onSave = vi.fn(async () => undefined),
    onCancel = vi.fn()
  ) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <PlaysetProposalEditForm
            proposal={proposal}
            onSave={onSave}
            onCancel={onCancel}
          />
        </ThemeProvider>
      );
    });
    return { view: container, onSave, onCancel };
  }

  function fieldByLabel(view: HTMLElement, label: string): HTMLElement | null {
    const labels = [...view.querySelectorAll("label")];
    const match = labels.find((l) => l.textContent === label);
    if (!match) return null;
    const id = match.htmlFor;
    return id
      ? view.querySelector(`[id='${id}']`)
      : (match.parentElement?.querySelector("input, textarea") ?? null);
  }

  function setFieldValue(field: HTMLElement | null, value: string) {
    if (!field) throw new Error("field not found");
    const proto =
      field.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function clickSave(view: HTMLElement) {
    const button = [...view.querySelectorAll("button")].find(
      (entry) => entry.getAttribute("aria-label") === "Save edited proposal"
    );
    if (!button) throw new Error("save button not found");
    act(() => {
      button.click();
    });
  }

  it("refuses an NPC edit with no name, naming the problem and saving nothing", async () => {
    const { view, onSave } = renderForm({
      kind: "npc",
      name: "Miri Tidewalker",
      voice: "Low and quick",
    });

    setFieldValue(fieldByLabel(view, "Name"), "  ");
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).not.toHaveBeenCalled();
    expect(view.textContent).toContain("a npc proposal must have a name");
  });

  it("refuses a location edit with no name, naming the problem and saving nothing", async () => {
    const { view, onSave } = renderForm({
      kind: "location",
      name: "The Drowned Bell",
      gmDetails: { descriptor: "A bell beneath the harbour" },
    });

    setFieldValue(fieldByLabel(view, "Name"), "");
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).not.toHaveBeenCalled();
    expect(view.textContent).toContain("a location proposal must have a name");
  });

  it("refuses a lore edit with no name, naming the problem and saving nothing", async () => {
    const { view, onSave } = renderForm({
      kind: "lore",
      name: "The Salt Tithe",
    });

    setFieldValue(fieldByLabel(view, "Name"), "");
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).not.toHaveBeenCalled();
    expect(view.textContent).toContain("a lore proposal must have a name");
  });

  it("hands a sound edited NPC to the host exactly as entered", async () => {
    const { view, onSave } = renderForm({
      kind: "npc",
      name: "Miri Tidewalker",
      voice: "Low and quick",
      gmDetails: { goal: "Get the ferry running" },
      notes: { public: "Ask at the tide gate." },
    });

    setFieldValue(fieldByLabel(view, "Name"), "Miri of the Tide Gate");
    setFieldValue(fieldByLabel(view, "Goal"), "Open the tide gate at low tide");
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).toHaveBeenCalledWith({
      kind: "npc",
      name: "Miri of the Tide Gate",
      voice: "Low and quick",
      gmDetails: { goal: "Open the tide gate at low tide" },
      notes: { public: "Ask at the tide gate." },
    });
  });

  it("refuses a random table edit with a gap, naming it, then accepts the table once the gap is fixed (#489)", async () => {
    const { view, onSave } = renderForm({
      kind: "random-table",
      name: "Harbour weather",
      dieSize: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });

    // Opening a gap (face 3 uncovered) refuses the save, naming the
    // gap, and nothing is handed to the host.
    setFieldValue(fieldByLabel(view, "Row 1 high"), "2");
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).not.toHaveBeenCalled();
    expect(view.textContent).toContain("Gap in ranges: no row covers 3.");

    // Closing the gap again -- with an edited result -- saves the
    // edited table exactly as entered.
    setFieldValue(fieldByLabel(view, "Row 1 high"), "3");
    setFieldValue(fieldByLabel(view, "Row 2 result"), "Tempest");
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).toHaveBeenCalledWith({
      kind: "random-table",
      name: "Harbour weather",
      dieSize: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Tempest" },
      ],
    });
  });

  it("refuses a random table edit with an overlap, naming it (#489)", async () => {
    const { view, onSave } = renderForm({
      kind: "random-table",
      name: "Harbour weather",
      dieSize: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });

    setFieldValue(fieldByLabel(view, "Row 2 low"), "3");
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).not.toHaveBeenCalled();
    expect(view.textContent).toContain(
      "Overlap in ranges: range 3-6 overlaps the ranges before it."
    );
  });

  it("refuses a plot step edit with no title, naming the problem, then hands a sound edit to the host (#489)", async () => {
    const { view, onSave } = renderForm({
      kind: "plot-step",
      title: "Open the tide gate",
      summary: "Miri works the winch at low tide.",
      details: "The chain is rusted through.",
    });

    setFieldValue(fieldByLabel(view, "Title"), "  ");
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).not.toHaveBeenCalled();
    expect(view.textContent).toContain(
      "a plot-step proposal must have a title"
    );

    setFieldValue(fieldByLabel(view, "Title"), "Row the ferry in");
    setFieldValue(fieldByLabel(view, "Summary"), "Cross before the tide turns.");
    setFieldValue(fieldByLabel(view, "Details"), "The ferry chain is rusted through.");
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).toHaveBeenCalledWith({
      kind: "plot-step",
      title: "Row the ferry in",
      summary: "Cross before the tide turns.",
      details: "The ferry chain is rusted through.",
    });
  });

  it("refuses an introduction edit with no text, naming the problem, then hands a sound edit to the host (#489)", async () => {
    const { view, onSave } = renderForm({
      kind: "introduction",
      introduction: "The harbour towns pay the salt tithe at dawn.",
    });

    setFieldValue(fieldByLabel(view, "Introduction"), "   ");
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).not.toHaveBeenCalled();
    expect(view.textContent).toContain(
      "an introduction proposal must have introduction text"
    );

    setFieldValue(
      fieldByLabel(view, "Introduction"),
      "The tide towns settle their debts at dusk."
    );
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).toHaveBeenCalledWith({
      kind: "introduction",
      introduction: "The tide towns settle their debts at dusk.",
    });
  });

  it("adds a row to a random table and saves the rows as edited (#683)", async () => {
    const { view, onSave } = renderForm({
      kind: "random-table",
      name: "Harbour weather",
      dieSize: 6,
      rows: [{ low: 1, high: 6, result: "Calm" }],
    });

    // Add a row, splitting the single range into two.
    const addButton = [...view.querySelectorAll("button")].find(
      (entry) => entry.getAttribute("aria-label") === "Add random table row"
    );
    expect(addButton).toBeDefined();
    act(() => {
      addButton!.click();
    });

    setFieldValue(fieldByLabel(view, "Row 1 high"), "3");
    setFieldValue(fieldByLabel(view, "Row 2 low"), "4");
    setFieldValue(fieldByLabel(view, "Row 2 high"), "6");
    setFieldValue(fieldByLabel(view, "Row 2 result"), "Storm");
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).toHaveBeenCalledWith({
      kind: "random-table",
      name: "Harbour weather",
      dieSize: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });
  });

  it("removes a row from a random table and saves the rows as edited (#683)", async () => {
    const { view, onSave } = renderForm({
      kind: "random-table",
      name: "Harbour weather",
      dieSize: 6,
      rows: [
        { low: 1, high: 3, result: "Calm" },
        { low: 4, high: 6, result: "Storm" },
      ],
    });

    const removeButton = [...view.querySelectorAll("button")].find(
      (entry) => entry.getAttribute("aria-label") === "Remove row 2"
    );
    expect(removeButton).toBeDefined();
    act(() => {
      removeButton!.click();
    });

    // With row 2 gone, face 4-6 is uncovered: the save is refused.
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(onSave).not.toHaveBeenCalled();
    expect(view.textContent).toContain("Gap in ranges");

    // Extend row 1 to cover the whole die, then save.
    setFieldValue(fieldByLabel(view, "Row 1 high"), "6");
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).toHaveBeenCalledWith({
      kind: "random-table",
      name: "Harbour weather",
      dieSize: 6,
      rows: [{ low: 1, high: 6, result: "Calm" }],
    });
  });

  it("leaves an unset die size unset when saving without entering one (#683)", async () => {
    const onSave = vi.fn(async () => undefined);
    const { view } = renderForm(
      {
        kind: "random-table",
        name: "Harbour weather",
        rows: [{ low: 1, high: 100, result: "Calm" }],
      },
      onSave
    );

    // The die size field starts empty (not pre-filled with 100).
    const dieField = fieldByLabel(view, "Die size") as HTMLInputElement | null;
    expect(dieField?.value).toBe("");

    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // Saved without a dieSize key: the proposal leaves it unset.
    expect(onSave).toHaveBeenCalledWith({
      kind: "random-table",
      name: "Harbour weather",
      rows: [{ low: 1, high: 100, result: "Calm" }],
    });
    const saved = (onSave.mock.calls as unknown as Array<
      [Record<string, unknown>]
    >)[0][0];
    expect("dieSize" in saved).toBe(false);
  });

  it("saves a die size the creator enters (#683)", async () => {
    const { view, onSave } = renderForm({
      kind: "random-table",
      name: "Harbour weather",
      rows: [{ low: 1, high: 6, result: "Calm" }],
    });

    setFieldValue(fieldByLabel(view, "Die size"), "6");
    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).toHaveBeenCalledWith({
      kind: "random-table",
      name: "Harbour weather",
      dieSize: 6,
      rows: [{ low: 1, high: 6, result: "Calm" }],
    });
  });

  it("shows a database refusal's own message when the host's save rejects, and keeps the form open", async () => {
    const { view, onSave } = renderForm(
      { kind: "lore", name: "The Salt Tithe" },
      vi.fn(async () => {
        throw { message: "proposal is no longer pending", code: "P0001" };
      })
    );

    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(view.textContent).toContain("proposal is no longer pending");
    expect(fieldByLabel(view, "Name")).not.toBeNull();
  });

  it("shows the builder's fixed failure wording with a reference, not the thrown message, for any other save failure", async () => {
    const { view } = renderForm(
      { kind: "lore", name: "The Salt Tithe" },
      vi.fn(async () => {
        throw new Error("connection to db-internal-7 refused");
      })
    );

    clickSave(view);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(view.textContent).toContain("The builder request failed. (ref: ");
    expect(view.textContent).not.toContain("db-internal-7");
  });
});
