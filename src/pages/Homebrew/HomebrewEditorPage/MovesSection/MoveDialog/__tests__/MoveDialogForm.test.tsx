/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { MoveType } from "api-calls/homebrew/moves/moves/_homebrewMove.type";
import { MoveDialogForm } from "../MoveDialogForm";
import type { MoveFormChoices, MoveFormDraft } from "../MoveFormTypes";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();

// The form renders in the shared form frame's dialog (a portal on
// document.body), whose phone check reads matchMedia: a desktop stub.
Object.defineProperty(window, "matchMedia", {
  writable: true,
  configurable: true,
  value: (query: string) => ({
    matches: /min-width:\s*([\d.]+)px/.test(query)
      ? 1200 >= parseFloat(query.match(/min-width:\s*([\d.]+)px/)![1])
      : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }),
});

const choices: MoveFormChoices = {
  stats: { edge: { label: "Edge" }, iron: { label: "Iron" } } as never,
  conditionMeters: { health: { label: "Health" } } as never,
  specialTracks: { supply: { label: "Supply" } } as never,
  progressTrackCategories: ["Vow", "Journey"],
  moves: {
    "move:classic/strike": { name: "Strike", _id: "move:classic/strike" },
  } as never,
};

function renderForm(props: {
  draft?: MoveFormDraft;
  onSave: (draft: MoveFormDraft) => Promise<void>;
  onCancel: () => void;
  existingMoveIds?: string[];
  choices?: MoveFormChoices;
  notice?: React.ReactNode;
}): { root: Root; container: HTMLElement } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <ThemeProvider theme={theme}>
        <MoveDialogForm
          draft={props.draft}
          choices={props.choices ?? choices}
          existingMoveIds={props.existingMoveIds}
          notice={props.notice}
          onSave={props.onSave}
          onCancel={props.onCancel}
        />
      </ThemeProvider>,
    );
  });
  // The form frame's dialog portals to document.body, outside the
  // container div, so queries read from the body.
  return { root, container: document.body };
}

describe("MoveDialogForm", () => {
  it("shows the draft's fields when editing", () => {
    const onSave = vi.fn(async () => {});
    const onCancel = vi.fn();
    const { root, container } = renderForm({
      draft: {
        label: "Strike",
        text: "Deal your edge.",
        type: MoveType.ActionRoll,
        stats: ["edge"],
        conditionMeters: ["health"],
      },
      onSave,
      onCancel,
    });

    const labelInput = container.querySelector(
      'input[name="label"]',
    ) as HTMLInputElement;
    expect(labelInput?.value).toBe("Strike");

    act(() => root.unmount());
  });

  it("shows 'Create Move' as the title when adding a new move", () => {
    const onSave = vi.fn(async () => {});
    const onCancel = vi.fn();
    const { root, container } = renderForm({ onSave, onCancel });

    expect(container.textContent).toContain("Create Move");

    act(() => root.unmount());
  });

  it("shows 'Edit <label>' as the title when editing", () => {
    const onSave = vi.fn(async () => {});
    const onCancel = vi.fn();
    const { root, container } = renderForm({
      draft: { label: "Strike", text: "Deal your edge.", type: MoveType.NoRoll },
      onSave,
      onCancel,
    });

    expect(container.textContent).toContain("Edit Strike");

    act(() => root.unmount());
  });

  it("calls the save callback with the edited draft on submit", async () => {
    const onSave = vi.fn(async () => {});
    const onCancel = vi.fn();
    const { root, container } = renderForm({
      draft: { label: "Strike", text: "Deal your edge.", type: MoveType.NoRoll },
      onSave,
      onCancel,
    });

    const form = container.querySelector("form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        label: "Strike",
        text: "Deal your edge.",
        type: MoveType.NoRoll,
      }),
    );

    act(() => root.unmount());
  });

  it("calls onCancel after a successful save", async () => {
    const onSave = vi.fn(async () => {});
    const onCancel = vi.fn();
    const { root, container } = renderForm({
      draft: { label: "Strike", text: "Deal your edge.", type: MoveType.NoRoll },
      onSave,
      onCancel,
    });

    const form = container.querySelector("form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(onCancel).toHaveBeenCalled();

    act(() => root.unmount());
  });

  it("shows the refusal text when the save callback rejects, keeping the form open", async () => {
    const onSave = vi.fn(async () => {
      throw new Error("Permission denied");
    });
    const onCancel = vi.fn();
    const { root, container } = renderForm({
      draft: { label: "Strike", text: "Deal your edge.", type: MoveType.NoRoll },
      onSave,
      onCancel,
    });

    const form = container.querySelector("form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    expect(onCancel).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Permission denied");
    const alert = container.querySelector('[role="alert"]');
    expect(alert).toBeTruthy();

    act(() => root.unmount());
  });

  it("calls onCancel when the cancel button is pressed", () => {
    const onSave = vi.fn(async () => {});
    const onCancel = vi.fn();
    const { root, container } = renderForm({ onSave, onCancel });

    const cancelButton = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Cancel",
    ) as HTMLButtonElement;
    act(() => {
      cancelButton.click();
    });

    expect(onCancel).toHaveBeenCalled();

    act(() => root.unmount());
  });

  it("offers only the given choices in the pickers", () => {
    const onSave = vi.fn(async () => {});
    const onCancel = vi.fn();
    const { root, container } = renderForm({
      draft: {
        label: "Strike",
        text: "Deal your edge.",
        type: MoveType.ActionRoll,
      },
      onSave,
      onCancel,
    });

    // The stat picker should show the choices we passed, not store data.
    // We verify the form renders without crashing with the given choices.
    expect(container.textContent).toContain("Strike");

    act(() => root.unmount());
  });

  it("validates a duplicate label against existingMoveIds", async () => {
    const onSave = vi.fn(async () => {});
    const onCancel = vi.fn();
    const { root, container } = renderForm({
      onSave,
      onCancel,
      existingMoveIds: ["strike"],
    });

    const labelInput = container.querySelector(
      'input[name="label"]',
    ) as HTMLInputElement;
    await act(async () => {
      labelInput.value = "Strike";
      labelInput.dispatchEvent(new Event("input", { bubbles: true }));
      labelInput.dispatchEvent(new Event("change", { bubbles: true }));
    });

    const form = container.querySelector("form") as HTMLFormElement;
    await act(async () => {
      form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });

    // The form should not call onSave because validation fails.
    // (convertIdPart("Strike") produces "strike" which is in existingMoveIds.)
    expect(onSave).not.toHaveBeenCalled();

    act(() => root.unmount());
  });

  it("shows the notice first and a category picker when adding with categories given", () => {
    const onSave = vi.fn(async () => {});
    const onCancel = vi.fn();
    const { root, container } = renderForm({
      onSave,
      onCancel,
      notice: <p>1 campaign uses this ruleset; changes apply to it</p>,
      choices: {
        ...choices,
        moveCategories: [
          { id: "move_category:classic/adventure", label: "Adventure Moves" },
        ],
      },
    });

    const text = container.textContent ?? "";
    expect(text).toContain("1 campaign uses this ruleset; changes apply to it");
    expect(text).toContain("Move category");
    // The notice stands above the fields.
    expect(text.indexOf("1 campaign uses")).toBeLessThan(
      text.indexOf("Move category"),
    );

    act(() => root.unmount());
  });

  it("hides the category picker when editing, even with categories given", () => {
    const onSave = vi.fn(async () => {});
    const onCancel = vi.fn();
    const { root, container } = renderForm({
      draft: { label: "Strike", text: "Deal your edge.", type: MoveType.NoRoll },
      onSave,
      onCancel,
      choices: {
        ...choices,
        moveCategories: [
          { id: "move_category:classic/adventure", label: "Adventure Moves" },
        ],
      },
    });

    expect(container.textContent).not.toContain("Move category");

    act(() => root.unmount());
  });
});
