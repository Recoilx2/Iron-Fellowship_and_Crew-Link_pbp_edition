/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { PlaysetProposalEditForm } from "../PlaysetProposalEditForm";
import { randomTableProposalOf } from "../../PlaysetPage/randomTableProposalOf";
import type { PlaysetRandomTableTableRow } from "api-calls/playsets/_getRef";
import type { PlaysetProposal } from "../../../../../supabase/functions/shared/playsetProposals";

// Seam under test: the proposal edit form's hand mode for random
// tables (#745, following #743's NPC and #744's places/lore
// pattern) at its public boundary -- the one form used both for a
// builder proposal before Apply and for a random table made by
// hand on the adventure page. In hand mode the form shows the
// table's name, its die and its rows (each a roll range and a
// result) with Add row and remove-row controls, plus the
// "Players can see this" switch last (off for a new table);
// saving goes through the adventure item save call under an id
// the form picked when it opened, and a failed save stays open
// showing the generic failure wording with its ref while keeping
// every field, so a retry writes under the same id. Adding a row
// while editing keeps the die. A table the shared checker refuses
// (a row with no roll range) writes nothing and shows the
// checker's own words. What this misses: the adventure page
// hosting the form and the database writing the table (the
// browser spec and savePlaysetItem's tests).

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

describe("PlaysetProposalEditForm hand mode for random tables (#745)", () => {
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
    handMode: Parameters<typeof PlaysetProposalEditForm>[0]["handMode"],
    onSave = vi.fn(async () => undefined)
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
            onCancel={vi.fn()}
            {...(handMode ? { handMode } : {})}
          />
        </ThemeProvider>
      );
    });
    // The hand form renders in the shared form frame's dialog, a
    // portal on the body rather than inside this container.
    return { view: document.body, onSave };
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

  function buttonByText(view: HTMLElement, text: string): HTMLElement {
    const button = [...view.querySelectorAll("button")].find(
      (entry) => entry.textContent?.trim() === text
    );
    if (!button) throw new Error(`"${text}" button not found`);
    return button;
  }

  async function clickButton(view: HTMLElement, text: string) {
    act(() => {
      buttonByText(view, text).click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  function switchInput(view: HTMLElement): HTMLInputElement | null {
    return view.querySelector<HTMLInputElement>('input[type="checkbox"]');
  }

  it("opens a saved table's hand edit with its die and rows, and adding a row keeps the die (#745)", async () => {
    const view = {
      id: "22222222-2222-4222-8222-222222222222",
      playset_id: PLAYSET_ID,
      name: "Harbour omens",
      shared_with_players: false,
      die_size: 8,
      rows: [
        { low: 1, high: 3, result: "A gull cries twice" },
        { low: 4, high: 7, result: "The tide bell sounds" },
      ],
      created_at: "2026-12-29T00:00:00Z",
      updated_at: "2026-12-29T00:00:00Z",
    } as PlaysetRandomTableTableRow;

    expect(randomTableProposalOf(view)).toEqual({
      kind: "random-table",
      name: "Harbour omens",
      dieSize: 8,
      rows: [
        { low: 1, high: 3, result: "A gull cries twice" },
        { low: 4, high: 7, result: "The tide bell sounds" },
      ],
    });

    const onSaved = vi.fn();
    const rendered = renderForm(randomTableProposalOf(view), {
      playsetId: PLAYSET_ID,
      itemId: view.id,
      sharedWithPlayers: view.shared_with_players,
      title: "Edit Harbour omens",
      onSaved,
    });
    const formView = rendered.view;

    expect(switchInput(formView)?.checked).toBe(false);
    expect(
      (fieldByLabel(formView, "Die size") as HTMLInputElement | null)?.value
    ).toBe("8");
    expect(
      (fieldByLabel(formView, "Row 2 result") as HTMLInputElement | null)
        ?.value
    ).toBe("The tide bell sounds");

    await clickButton(formView, "Add row");
    setFieldValue(fieldByLabel(formView, "Row 3 low"), "8");
    setFieldValue(fieldByLabel(formView, "Row 3 high"), "8");
    setFieldValue(
      fieldByLabel(formView, "Row 3 result"),
      "A bell tolls under the harbour"
    );

    await clickButton(formView, "Save");

    expect(savePlaysetItem).toHaveBeenCalledWith({
      playsetId: PLAYSET_ID,
      item: {
        kind: "random-table",
        name: "Harbour omens",
        dieSize: 8,
        rows: [
          { low: 1, high: 3, result: "A gull cries twice" },
          { low: 4, high: 7, result: "The tide bell sounds" },
          { low: 8, high: 8, result: "A bell tolls under the harbour" },
        ],
        id: view.id,
        sharedWithPlayers: false,
      },
    });
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("adds a new table by hand with the switch off, keeping every field and the same id when the save call fails, then saves on retry (#745)", async () => {
    savePlaysetItem
      .mockRejectedValueOnce(new Error("connection to db-internal-7 refused"))
      .mockResolvedValueOnce({ itemId: "saved-id", itemKind: "random-table" });
    const onSaved = vi.fn();
    const { view, onSave } = renderForm(
      { kind: "random-table", name: "", rows: [] },
      {
        playsetId: PLAYSET_ID,
        title: "Add table",
        onSaved,
      }
    );

    expect(view.textContent).toContain("Players can see this");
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

    expect(view.textContent).toContain("The builder request failed. (ref: ");
    expect(view.textContent).not.toContain("db-internal-7");
    expect(onSaved).not.toHaveBeenCalled();
    expect(
      (fieldByLabel(view, "Name") as HTMLInputElement | null)?.value
    ).toBe("Harbour rumours");
    expect(
      (fieldByLabel(view, "Die size") as HTMLInputElement | null)?.value
    ).toBe("6");
    expect(
      (fieldByLabel(view, "Row 1 result") as HTMLInputElement | null)?.value
    ).toBe("The ferryman will row you for a secret");

    await clickButton(view, "Save");

    expect(savePlaysetItem).toHaveBeenCalledTimes(2);
    const firstId = (
      savePlaysetItem.mock.calls[0][0].item as { id: string }
    ).id;
    const secondId = (
      savePlaysetItem.mock.calls[1][0].item as { id: string }
    ).id;
    expect(firstId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
    );
    expect(secondId).toBe(firstId);
    expect(savePlaysetItem).toHaveBeenLastCalledWith({
      playsetId: PLAYSET_ID,
      item: {
        kind: "random-table",
        name: "Harbour rumours",
        dieSize: 6,
        rows: [{ low: 1, high: 6, result: "The ferryman will row you for a secret" }],
        id: firstId,
        sharedWithPlayers: false,
      },
    });
    expect(onSave).not.toHaveBeenCalled();
    expect(onSaved).toHaveBeenCalledTimes(1);
  });

  it("shows the shared checker's refusal and writes nothing for a row with no roll range, keeping what was typed (#745)", async () => {
    const onSaved = vi.fn();
    const { view } = renderForm(
      { kind: "random-table", name: "", rows: [] },
      {
        playsetId: PLAYSET_ID,
        title: "Add table",
        onSaved,
      }
    );

    setFieldValue(fieldByLabel(view, "Name"), "Harbour rumours");
    setFieldValue(fieldByLabel(view, "Die size"), "6");
    await clickButton(view, "Add row");
    setFieldValue(
      fieldByLabel(view, "Row 1 result"),
      "The ferryman will row you for a secret"
    );

    await clickButton(view, "Save");

    expect(view.textContent).toContain("Range 0 starts before 1.");
    expect(savePlaysetItem).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(
      (fieldByLabel(view, "Row 1 result") as HTMLInputElement | null)?.value
    ).toBe("The ferryman will row you for a secret");
  });
});
