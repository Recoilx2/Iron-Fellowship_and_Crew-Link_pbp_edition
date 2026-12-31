/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import {
  HAND_FORM_PLAYSET_ID,
  clickHandFormButton,
  handFormFieldByLabel,
  handFormSwitchInput,
  renderHandForm,
  setHandFormFieldValue,
  type RenderedHandForm,
} from "./handFormHarness";
import type { PlaysetProposal } from "../../../../../supabase/functions/shared/playsetProposals";

// Seam under test: the proposal edit form's reveal wording (#827)
// at its public boundary -- a new NPC, place or lore entry's hand
// form shows "Revealed when a campaign starts" off with its line,
// a new random table's form shows "GM only" on with its line, and
// turning "GM only" off saves the table shared with players (the
// same sharing flag as before, inverted for the table switch).
// Rendering and field helpers come from ./handFormHarness.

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

describe("PlaysetProposalEditForm reveal wording (#827)", () => {
  let rendered: RenderedHandForm | undefined;

  afterEach(() => {
    rendered?.unmount();
    rendered = undefined;
    vi.clearAllMocks();
  });

  const revealedForms: Array<[string, PlaysetProposal]> = [
    ["NPC", { kind: "npc", name: "" }],
    ["place", { kind: "location", name: "" }],
    ["lore entry", { kind: "lore", name: "" }],
  ];

  for (const [kindLabel, proposal] of revealedForms) {
    it(`shows "Revealed when a campaign starts" off, with its line, on a new ${kindLabel} form`, () => {
      rendered = renderHandForm(proposal);
      const { view } = rendered;

      expect(view.textContent).toContain(
        "Revealed when a campaign starts"
      );
      expect(view.textContent).toContain(
        "Leave it off to reveal it during play."
      );
      expect(handFormSwitchInput(view)?.checked).toBe(false);
    });
  }

  it('shows "GM only" on, with its line, on a new random table form', () => {
    rendered = renderHandForm({ kind: "random-table", name: "", rows: [] });
    const { view } = rendered;

    expect(view.textContent).toContain("GM only");
    expect(view.textContent).toContain(
      "Players never see a GM-only table, and rolls on it show only to GMs."
    );
    expect(handFormSwitchInput(view)?.checked).toBe(true);
  });

  it('saving a new table with "GM only" off shares it with players', async () => {
    rendered = renderHandForm({ kind: "random-table", name: "", rows: [] });
    const { view } = rendered;

    act(() => {
      handFormSwitchInput(view)?.click();
    });
    expect(handFormSwitchInput(view)?.checked).toBe(false);

    setHandFormFieldValue(handFormFieldByLabel(view, "Name"), "Harbour rumours");
    setHandFormFieldValue(handFormFieldByLabel(view, "Die size"), "6");
    await clickHandFormButton(view, "Add row");
    setHandFormFieldValue(handFormFieldByLabel(view, "Row 1 low"), "1");
    setHandFormFieldValue(handFormFieldByLabel(view, "Row 1 high"), "6");
    setHandFormFieldValue(
      handFormFieldByLabel(view, "Row 1 result"),
      "The ferryman will row you for a secret"
    );

    await clickHandFormButton(view, "Save");

    expect(savePlaysetItem).toHaveBeenCalledWith({
      playsetId: HAND_FORM_PLAYSET_ID,
      item: expect.objectContaining({
        kind: "random-table",
        name: "Harbour rumours",
        sharedWithPlayers: true,
      }),
    });
  });
});
