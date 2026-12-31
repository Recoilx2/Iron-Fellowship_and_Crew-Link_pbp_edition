/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { PlaysetProposalEditForm } from "../PlaysetProposalEditForm";
import type { PlaysetProposal } from "../../../../../supabase/functions/shared/playsetProposals";

// Seam under test: the proposal edit form's reveal wording (#827)
// at its public boundary -- a new NPC, place or lore entry's hand
// form shows "Revealed when a campaign starts" off with its line,
// a new random table's form shows "GM only" on with its line, and
// turning "GM only" off saves the table shared with players (the
// same sharing flag as before, inverted for the table switch).

interface SaveCall {
  playsetId: string;
  item: { id: string } & Record<string, unknown>;
}

const savePlaysetItem = vi.hoisted(() =>
  vi.fn(async (params: SaveCall) => {
    void params;
    return { itemId: "saved-id", itemKind: "random-table" };
  })
);

vi.mock("api-calls/playsets/savePlaysetItem", () => ({
  savePlaysetItem,
}));

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();
const PLAYSET_ID = "11111111-1111-4111-8111-111111111111";

describe("PlaysetProposalEditForm reveal wording (#827)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  function renderNewForm(proposal: PlaysetProposal) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <PlaysetProposalEditForm
            proposal={proposal}
            onSave={vi.fn(async () => undefined)}
            onCancel={vi.fn()}
            handMode={{ playsetId: PLAYSET_ID, title: "Add item" }}
          />
        </ThemeProvider>
      );
    });
    // The hand form renders in the shared form frame's dialog, a
    // portal on the body rather than inside this container.
    return document.body;
  }

  function switchInput(view: HTMLElement): HTMLInputElement | null {
    return view.querySelector<HTMLInputElement>('input[type="checkbox"]');
  }

  function fieldByLabel(view: HTMLElement, label: string): HTMLElement | null {
    const labels = [...view.querySelectorAll("label")];
    const match = labels.find((l) => l.textContent === label);
    if (!match) return null;
    const id = match.htmlFor;
    return id
      ? view.querySelector(`[id='${id}']`)
      : (match.parentElement?.querySelector("input, textarea, select") ??
        null);
  }

  function setFieldValue(field: HTMLElement | null, value: string) {
    if (!field) throw new Error("field not found");
    const proto =
      field.tagName === "TEXTAREA"
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    setter?.call(field, value);
    act(() => {
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  async function clickButton(view: HTMLElement, text: string) {
    const button = [...view.querySelectorAll("button")].find(
      (entry) => entry.textContent?.trim() === text
    );
    if (!button) throw new Error(`"${text}" button not found`);
    act(() => {
      button.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  const revealedForms: Array<[string, PlaysetProposal]> = [
    ["NPC", { kind: "npc", name: "" }],
    ["place", { kind: "location", name: "" }],
    ["lore entry", { kind: "lore", name: "" }],
  ];

  for (const [kindLabel, proposal] of revealedForms) {
    it(`shows "Revealed when a campaign starts" off, with its line, on a new ${kindLabel} form`, () => {
      const view = renderNewForm(proposal);

      expect(view.textContent).toContain(
        "Revealed when a campaign starts"
      );
      expect(view.textContent).toContain(
        "Leave it off to reveal it during play."
      );
      expect(switchInput(view)?.checked).toBe(false);
    });
  }

  it('shows "GM only" on, with its line, on a new random table form', () => {
    const view = renderNewForm({ kind: "random-table", name: "", rows: [] });

    expect(view.textContent).toContain("GM only");
    expect(view.textContent).toContain(
      "Players never see a GM-only table, and rolls on it show only to GMs."
    );
    expect(switchInput(view)?.checked).toBe(true);
  });

  it('saving a new table with "GM only" off shares it with players', async () => {
    const view = renderNewForm({ kind: "random-table", name: "", rows: [] });

    act(() => {
      switchInput(view)?.click();
    });
    expect(switchInput(view)?.checked).toBe(false);

    setFieldValue(fieldByLabel(view, "Name"), "Harbour rumours");
    setFieldValue(fieldByLabel(view, "Die size"), "6");
    await clickButton(view, "Add row");
    setFieldValue(fieldByLabel(view, "Row 1 low"), "1");
    setFieldValue(fieldByLabel(view, "Row 1 high"), "6");
    setFieldValue(
      fieldByLabel(view, "Row 1 result"),
      "The ferryman will row you for a secret"
    );

    await clickButton(view, "Save");

    expect(savePlaysetItem).toHaveBeenCalledWith({
      playsetId: PLAYSET_ID,
      item: expect.objectContaining({
        kind: "random-table",
        name: "Harbour rumours",
        sharedWithPlayers: true,
      }),
    });
  });
});
