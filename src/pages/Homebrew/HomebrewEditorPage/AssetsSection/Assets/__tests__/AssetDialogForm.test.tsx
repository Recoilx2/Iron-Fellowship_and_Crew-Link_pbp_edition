/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { AssetDialogForm } from "../AssetDialogForm";
import type { AssetFormChoices, AssetFormDraft } from "../AssetFormTypes";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const theme = createTheme();

const choices: AssetFormChoices = {
  existingAssetIds: ["existing_asset"],
  assets: {
    "asset:classic/sword": {
      _id: "asset:classic/sword",
      name: "Sword",
    } as never,
  },
};

const draft: AssetFormDraft = {
  label: "Full Asset",
  requirement: "Some requirement",
  abilities: [{ name: "Ability One", text: "Do a thing", defaultEnabled: true }],
  options: [{ type: "text", label: "Text Option" }],
  controls: [{ type: "checkbox", label: "Check Control" }],
};

function renderForm(props: {
  draft?: AssetFormDraft;
  onSave: (draft: AssetFormDraft) => Promise<void>;
  onClose: () => void;
}): { root: Root; container: HTMLDivElement } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <ThemeProvider theme={theme}>
        <AssetDialogForm
          draft={props.draft}
          choices={choices}
          onSave={props.onSave}
          onClose={props.onClose}
        />
      </ThemeProvider>,
    );
  });
  return { root, container };
}

function setNativeValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function submit(container: HTMLDivElement) {
  const form = container.querySelector("form") as HTMLFormElement;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

describe("AssetDialogForm", () => {
  it("shows the draft's fields when editing", () => {
    const onSave = vi.fn(async () => {});
    const onClose = vi.fn();
    const { root, container } = renderForm({ draft, onSave, onClose });

    const labelInput = container.querySelector(
      'input[name="label"]',
    ) as HTMLInputElement;
    expect(labelInput?.value).toBe("Full Asset");
    expect(container.textContent).toContain("Edit Full Asset");

    act(() => root.unmount());
  });

  it("shows 'Create Asset' as the title when adding a new asset", () => {
    const onSave = vi.fn(async () => {});
    const onClose = vi.fn();
    const { root, container } = renderForm({ onSave, onClose });

    expect(container.textContent).toContain("Create Asset");

    act(() => root.unmount());
  });

  it("calls the save callback with the edited draft on submit", async () => {
    const onSave = vi.fn(async () => {});
    const onClose = vi.fn();
    const { root, container } = renderForm({ draft, onSave, onClose });

    const labelInput = container.querySelector(
      'input[name="label"]',
    ) as HTMLInputElement;
    await act(async () => {
      setNativeValue(labelInput, "Edited Asset");
    });

    await submit(container);

    expect(onSave).toHaveBeenCalledWith(
      expect.objectContaining({
        label: "Edited Asset",
        requirement: "Some requirement",
        abilities: [
          { name: "Ability One", text: "Do a thing", defaultEnabled: true },
        ],
        options: [{ type: "text", label: "Text Option" }],
        controls: [{ type: "checkbox", label: "Check Control" }],
      }),
    );

    act(() => root.unmount());
  });

  it("calls onClose after a successful save", async () => {
    const onSave = vi.fn(async () => {});
    const onClose = vi.fn();
    const { root, container } = renderForm({ draft, onSave, onClose });

    await submit(container);

    expect(onClose).toHaveBeenCalled();

    act(() => root.unmount());
  });

  it("shows the refusal text when the save callback rejects, keeping the form open with what was typed", async () => {
    const onSave = vi.fn(async () => {
      throw new Error("Permission denied");
    });
    const onClose = vi.fn();
    const { root, container } = renderForm({ draft, onSave, onClose });

    const labelInput = container.querySelector(
      'input[name="label"]',
    ) as HTMLInputElement;
    await act(async () => {
      setNativeValue(labelInput, "Edited Asset");
    });

    await submit(container);

    expect(onClose).not.toHaveBeenCalled();
    expect(container.textContent).toContain("Permission denied");
    const alert = container.querySelector('[role="alert"]');
    expect(alert).toBeTruthy();
    // Nothing typed is lost: the form still shows the edited label.
    expect(labelInput.value).toBe("Edited Asset");

    act(() => root.unmount());
  });

  it("validates a duplicate label against the choices' existing asset ids", async () => {
    const onSave = vi.fn(async () => {});
    const onClose = vi.fn();
    const { root, container } = renderForm({ onSave, onClose });

    const labelInput = container.querySelector(
      'input[name="label"]',
    ) as HTMLInputElement;
    await act(async () => {
      // convertIdPart("Existing Asset") is "existing_asset", which the
      // choices list as an existing id, so the duplicate check fires.
      setNativeValue(labelInput, "Existing Asset");
    });

    await submit(container);

    expect(onSave).not.toHaveBeenCalled();

    act(() => root.unmount());
  });
});
