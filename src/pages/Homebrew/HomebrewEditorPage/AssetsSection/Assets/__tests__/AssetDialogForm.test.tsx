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
  choices?: AssetFormChoices;
  notice?: React.ReactNode;
}): { root: Root; container: HTMLElement } {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <ThemeProvider theme={theme}>
        <AssetDialogForm
          draft={props.draft}
          choices={props.choices ?? choices}
          notice={props.notice}
          onSave={props.onSave}
          onClose={props.onClose}
        />
      </ThemeProvider>,
    );
  });
  // The form frame's dialog portals to document.body, outside the
  // container div, so queries read from the body.
  return { root, container: document.body };
}

function setNativeValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function submit(container: HTMLElement) {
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

  it("shows the notice first and a collection picker when adding with collections given", () => {
    const onSave = vi.fn(async () => {});
    const onClose = vi.fn();
    const { root, container } = renderForm({
      onSave,
      onClose,
      notice: <p>1 campaign uses this ruleset; changes apply to it</p>,
      choices: {
        ...choices,
        collections: [
          { id: "asset_collection:classic/companion", label: "Companion Assets" },
        ],
      },
    });

    const text = container.textContent ?? "";
    expect(text).toContain("1 campaign uses this ruleset; changes apply to it");
    expect(text).toContain("Asset collection");
    // The notice stands above the fields.
    expect(text.indexOf("1 campaign uses")).toBeLessThan(
      text.indexOf("Asset collection"),
    );

    act(() => root.unmount());
  });

  it("hides the collection picker when editing, even with collections given", () => {
    const onSave = vi.fn(async () => {});
    const onClose = vi.fn();
    const { root, container } = renderForm({
      draft,
      onSave,
      onClose,
      choices: {
        ...choices,
        collections: [
          { id: "asset_collection:classic/companion", label: "Companion Assets" },
        ],
      },
    });

    expect(container.textContent).not.toContain("Asset collection");

    act(() => root.unmount());
  });
});
