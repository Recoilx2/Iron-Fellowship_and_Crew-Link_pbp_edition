/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { PlaysetProposalEditForm } from "../PlaysetProposalEditForm";
import type {
  PlaysetLocationProposal,
  PlaysetLoreProposal,
  PlaysetNPCProposal,
} from "../../../../../supabase/functions/shared/playsetProposals";

// Seam under test: the playset proposal edit form (#381) at its public
// boundary -- given a checked NPC, location or lore proposal, its
// fields, saving validates the edited version with the shared shape
// check (#378): a missing name is refused naming the problem and
// nothing is saved; a sound edit is handed to the host exactly as
// entered. What this misses: the card hosting the form, the save call
// and the database rules (the card test, the builder client tests and
// proposalEdits.live.test.ts).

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
    proposal: PlaysetNPCProposal | PlaysetLocationProposal | PlaysetLoreProposal,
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
});
