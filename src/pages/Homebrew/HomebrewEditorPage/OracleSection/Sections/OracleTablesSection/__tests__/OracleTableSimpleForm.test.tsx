/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { OracleTableSimpleForm } from "../OracleTableSimpleForm";
import type {
  OracleTableFormChoices,
  OracleTableFormDraft,
} from "../OracleTableFormTypes";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();

const choices: OracleTableFormChoices = {
  tables: {
    "oracle_rollable:classic/weather": {
      _id: "oracle_rollable:classic/weather",
      name: "Weather",
    },
  } as never,
};

const draft: OracleTableFormDraft = {
  name: "Weather",
  showDetails: false,
  columnValues: [
    { rollChance: 60, result: "Clear" },
    { rollChance: 40, result: "Stormy" },
  ],
};

function renderForm(props: {
  draft?: OracleTableFormDraft;
  onSave: (draft: OracleTableFormDraft) => Promise<void>;
  onClose: () => void;
}): { root: Root; container: HTMLDivElement } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <ThemeProvider theme={theme}>
        <OracleTableSimpleForm
          draft={props.draft}
          choices={choices}
          onSave={props.onSave}
          onClose={props.onClose}
        />
      </ThemeProvider>
    );
  });
  return { root, container };
}

async function submit(container: HTMLElement) {
  const form = container.querySelector("form") as HTMLFormElement;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("OracleTableSimpleForm", () => {
  it("shows the draft's name and rows when editing", () => {
    const { root, container } = renderForm({
      draft,
      onSave: vi.fn(async () => {}),
      onClose: vi.fn(),
    });

    expect(container.textContent).toContain("Edit Weather");
    const name = container.querySelector('input[name="name"]') as HTMLInputElement;
    expect(name.value).toBe("Weather");
    const results = Array.from(
      container.querySelectorAll<HTMLInputElement>(
        'input[name^="columnValues."][name$=".result"]'
      )
    ).map((i) => i.value);
    expect(results).toEqual(["Clear", "Stormy"]);
    const chances = Array.from(
      container.querySelectorAll<HTMLInputElement>(
        'input[name^="columnValues."][name$=".rollChance"]'
      )
    ).map((i) => i.value);
    expect(chances).toEqual(["60", "40"]);

    act(() => root.unmount());
  });

  it("shows 'Create Table' when adding a new table", () => {
    const { root, container } = renderForm({
      onSave: vi.fn(async () => {}),
      onClose: vi.fn(),
    });
    expect(container.textContent).toContain("Create Table");
    act(() => root.unmount());
  });

  it("calls the save callback with the edited draft, then closes", async () => {
    const onSave = vi.fn(async () => {});
    const onClose = vi.fn();
    const { root, container } = renderForm({ draft, onSave, onClose });

    await submit(container);

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "Weather",
        showDetails: false,
        columnValues: [
          { rollChance: 60, result: "Clear" },
          { rollChance: 40, result: "Stormy" },
        ],
      })
    );
    expect(onClose).toHaveBeenCalled();

    act(() => root.unmount());
  });

  it("shows the refusal and keeps the form open with what was typed", async () => {
    const onSave = vi.fn(async () => {
      throw new Error("Permission denied");
    });
    const onClose = vi.fn();
    const { root, container } = renderForm({ draft, onSave, onClose });

    await submit(container);

    expect(onClose).not.toHaveBeenCalled();
    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toContain("Permission denied");
    const name = container.querySelector('input[name="name"]') as HTMLInputElement;
    expect(name.value).toBe("Weather");
    expect(
      container.querySelectorAll('input[name$=".result"]').length
    ).toBe(2);

    act(() => root.unmount());
  });

  it("does not save when the roll chances do not sum to 100", async () => {
    const onSave = vi.fn(async () => {});
    const { root, container } = renderForm({
      draft: { ...draft, columnValues: [{ rollChance: 50, result: "Clear" }] },
      onSave,
      onClose: vi.fn(),
    });

    await submit(container);

    expect(onSave).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Total roll chance must sum to 100%");

    act(() => root.unmount());
  });

  it("closes without saving when Cancel is pressed", () => {
    const onSave = vi.fn(async () => {});
    const onClose = vi.fn();
    const { root, container } = renderForm({ onSave, onClose });

    const cancel = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent === "Cancel"
    ) as HTMLButtonElement;
    act(() => cancel.click());

    expect(onClose).toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();

    act(() => root.unmount());
  });
});
