/** @vitest-environment jsdom */
import { describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import { OracleTableSimpleForm } from "../OracleTableSimpleForm";
import { OracleTableDialog } from "../OracleTableDialog";
import type {
  OracleTableFormChoices,
  OracleTableFormDraft,
} from "../OracleTableFormTypes";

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
  // The form frame's dialog portals to document.body, outside the
  // container div, so queries read from the body.
  return { root, container: document.body as unknown as HTMLDivElement };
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
    expect(container.textContent).toContain("Total roll chance must sum to 100");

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

  it("opens on the new draft when an already-mounted dialog is given another table to edit", () => {
    // The homebrew editor keeps the dialog mounted and swaps the draft:
    // the form must show the table it was just handed, not the last one.
    const containerEl = document.createElement("div");
    document.body.appendChild(containerEl);
    const root = createRoot(containerEl);
    const render = (forDraft: OracleTableFormDraft) =>
      act(() => {
        root.render(
          <ThemeProvider theme={theme}>
            <OracleTableDialog
              open
              draft={forDraft}
              choices={choices}
              onSave={vi.fn(async () => {})}
              onClose={vi.fn()}
            />
          </ThemeProvider>
        );
      });
    render(draft);
    const nameOf = () =>
      (document.querySelector('input[name="name"]') as HTMLInputElement)
        ?.value;
    expect(nameOf()).toBe("Weather");

    render({
      ...draft,
      name: "Storm",
      columnValues: [{ rollChance: 100, result: "Rain" }],
    });
    expect(nameOf()).toBe("Storm");

    act(() => root.unmount());
  });

  it("shows the notice first and a collection picker only when adding with collections given", () => {
    // Adding, with collections offered: the notice stands above the
    // fields and the picker is there.
    const adding = renderForm({
      onSave: vi.fn(async () => {}),
      onClose: vi.fn(),
    });
    expect(adding.container.textContent).not.toContain("Oracle collection");
    act(() => adding.root.unmount());

    const withCollections = (() => {
      const containerEl = document.createElement("div");
      document.body.appendChild(containerEl);
      const root = createRoot(containerEl);
      act(() => {
        root.render(
          <ThemeProvider theme={theme}>
            <OracleTableSimpleForm
              title={"Add oracle table"}
              notice={<p>2 campaigns use this ruleset.</p>}
              choices={{
                ...choices,
                collections: [
                  { id: "oracle_collection:classic/settlement", label: "Settlement" },
                ],
              }}
              onSave={vi.fn(async () => {})}
              onClose={vi.fn()}
            />
          </ThemeProvider>
        );
      });
      return { root, container: document.body };
    })();
    expect(withCollections.container.textContent).toContain(
      "2 campaigns use this ruleset."
    );
    expect(withCollections.container.textContent).toContain("Oracle collection");
    const notice = Array.from(
      withCollections.container.querySelectorAll("p")
    ).find((p) => p.textContent?.includes("2 campaigns use this ruleset."));
    const nameInput = withCollections.container.querySelector(
      'input[name="name"]'
    );
    expect(notice).toBeTruthy();
    expect(nameInput).toBeTruthy();
    expect(
      notice!.compareDocumentPosition(nameInput!) & 4
    ).toBeTruthy();
    act(() => withCollections.root.unmount());

    // Editing: no collection picker, whatever the choices offer.
    const editing = (() => {
      const containerEl = document.createElement("div");
      document.body.appendChild(containerEl);
      const root = createRoot(containerEl);
      act(() => {
        root.render(
          <ThemeProvider theme={theme}>
            <OracleTableSimpleForm
              draft={draft}
              choices={{
                ...choices,
                collections: [
                  { id: "oracle_collection:classic/settlement", label: "Settlement" },
                ],
              }}
              onSave={vi.fn(async () => {})}
              onClose={vi.fn()}
            />
          </ThemeProvider>
        );
      });
      return { root, container: document.body };
    })();
    expect(editing.container.textContent).not.toContain("Oracle collection");
    act(() => editing.root.unmount());
  });
});
