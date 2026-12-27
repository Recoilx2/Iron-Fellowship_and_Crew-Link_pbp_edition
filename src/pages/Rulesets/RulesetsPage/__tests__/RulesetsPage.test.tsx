/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { MemoryRouter, useLocation } from "react-router-dom";
import { ThemeProvider, createTheme } from "@mui/material";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const listRulesetRows = vi.hoisted(() => vi.fn());
const getRulesetRow = vi.hoisted(() => vi.fn());
const importRuleset = vi.hoisted(() => vi.fn());
const copyRuleset = vi.hoisted(() => vi.fn());
const updateRuleset = vi.hoisted(() => vi.fn());
const saveAs = vi.hoisted(() => vi.fn());

vi.mock("api-calls/rulesets/listRulesetRows", () => ({
  listRulesetRows,
}));
vi.mock("api-calls/rulesets/getRulesetRow", () => ({
  getRulesetRow,
}));
vi.mock("api-calls/rulesets/deleteRuleset", () => ({
  deleteRuleset: vi.fn(async () => "deleted"),
}));
vi.mock("api-calls/rulesets/importRuleset", () => ({
  importRuleset,
}));
vi.mock("api-calls/rulesets/copyRuleset", () => ({
  copyRuleset,
}));
vi.mock("api-calls/rulesets/updateRuleset", () => ({
  updateRuleset,
}));
vi.mock("file-saver", () => ({
  saveAs,
}));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/Layout/PageHeader", () => ({
  PageHeader: (props: { label?: string }) => <h1>{props.label}</h1>,
}));
vi.mock("components/shared/Layout/PageContent", () => ({
  PageContent: (props: { children?: React.ReactNode }) => (
    <div>{props.children}</div>
  ),
}));

type TestHomebrewCollection = {
  base?: {
    id: string;
    type: "expansion";
    title: string;
    editors: string[];
    viewers?: string[];
    creator: string;
    rulesetId: string;
  };
};

type TestState = {
  auth: { uid: string };
  appState: {
    screenReaderAnnouncement?: string;
    screenReaderAnnouncementId: number;
  };
  users: {
    userMap: Record<string, { doc?: { displayName: string } }>;
    loadUserDocuments: (ids: string[]) => void;
  };
  homebrew: {
    loading: boolean;
    error?: string;
    sortedHomebrewCollectionIds: string[];
    collections: Record<string, TestHomebrewCollection>;
    createExpansion: (expansion: Record<string, unknown>) => Promise<string>;
  };
};

const state: TestState = {
  auth: { uid: "me" },
  appState: { screenReaderAnnouncement: undefined, screenReaderAnnouncementId: 0 },
  users: { userMap: {}, loadUserDocuments: () => {} },
  homebrew: {
    loading: false,
    error: undefined,
    sortedHomebrewCollectionIds: [],
    collections: {},
    createExpansion: vi.fn(async () => "new-collection"),
  },
};
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { RulesetsPage } from "../RulesetsPage";

const theme = createTheme();

/** Shows the router's current path, so a test can see where the page went. */
function LocationProbe() {
  return <p data-testid={"location"}>{useLocation().pathname}</p>;
}

describe("RulesetsPage", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
    state.homebrew.loading = false;
    state.homebrew.error = undefined;
    state.homebrew.sortedHomebrewCollectionIds = [];
    state.homebrew.collections = {};
  });

  async function renderPage() {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter>
            <RulesetsPage />
            <LocationProbe />
          </MemoryRouter>
        </ThemeProvider>
      );
    });
    // Let the catalogue list promise settle.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    return container;
  }

  it("shows the failure state when the catalogue read through the rulesets data calls fails", async () => {
    listRulesetRows.mockRejectedValue(new Error("rulesets request failed: boom"));

    const view = await renderPage();

    expect(view.textContent).toContain("Error loading your rulesets.");
    expect(view.textContent).not.toContain("No rulesets found.");
    expect(listRulesetRows).toHaveBeenCalled();
  });

  it("names a user ruleset's creator, marks an orphaned one creator removed, and offers delete only to its creator", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ status: 404, ok: false, json: async () => ({}) }))
    );
    const loadUserDocuments = vi.fn(() => {});
    state.users.loadUserDocuments = loadUserDocuments;
    state.users.userMap = {
      me: { doc: { displayName: "Me Myself" } },
      "other-id": { doc: { displayName: "Ada Other" } },
    };
    listRulesetRows.mockResolvedValue([
      {
        id: "own-1",
        name: "Own Ruleset",
        creator: "me",
        source: "user",
        content: null,
        settings: {},
        copied_from: null,
      },
      {
        id: "other-1",
        name: "Other Ruleset",
        creator: "other-id",
        source: "user",
        content: null,
        settings: {},
        copied_from: null,
      },
      {
        id: "orphan-1",
        name: "Orphan Ruleset",
        creator: null,
        source: "user",
        content: null,
        settings: {},
        copied_from: null,
      },
    ]);

    const view = await renderPage();

    expect(view.textContent).toContain("User ruleset by Me Myself");
    expect(view.textContent).toContain("User ruleset by Ada Other");
    expect(view.textContent).toContain("creator removed");
    expect(loadUserDocuments).toHaveBeenCalledWith(
      expect.arrayContaining(["me", "other-id"])
    );
    const labels = Array.from(view.querySelectorAll("button")).map((button) =>
      button.getAttribute("aria-label")
    );
    expect(labels).toContain("Delete Own Ruleset");
    expect(labels).not.toContain("Delete Other Ruleset");
    expect(labels).not.toContain("Delete Orphan Ruleset");
    vi.unstubAllGlobals();
  });

  // The export/import seam (#289): the page's buttons and file picker
  // act through the catalogue load, the ruleset file module and the
  // import/update API calls, all at the page's boundaries here.
  function validPackage(overrides: Record<string, unknown> = {}) {
    return {
      _id: "own_ruleset",
      type: "ruleset",
      datasworn_version: "0.3.0",
      title: "Own Ruleset",
      url: "https://example.com/own-ruleset",
      license: "https://creativecommons.org/licenses/by/4.0",
      date: "2026-11-27",
      authors: [{ name: "Stack Template" }],
      rules: {
        stats: {},
        condition_meters: {},
        special_tracks: {},
        impacts: {},
        tags: {},
      },
      oracles: {},
      moves: {},
      assets: {},
      ...overrides,
    };
  }

  function ownRow(overrides: Record<string, unknown> = {}) {
    return {
      id: "own-1",
      name: "Own Ruleset",
      creator: "me",
      source: "user",
      content: validPackage(),
      settings: { actionTotalCap: 12 },
      copied_from: null,
      ...overrides,
    };
  }

  function otherRow() {
    return {
      id: "other-1",
      name: "Other Ruleset",
      creator: "other-id",
      source: "user",
      content: validPackage({ _id: "other_ruleset", title: "Other Ruleset" }),
      settings: {},
      copied_from: null,
    };
  }

  /** A button on the page found by its visible text. */
  function buttonByText(view: HTMLElement, text: string): HTMLButtonElement {
    const found = Array.from(view.querySelectorAll("button")).find(
      (candidate) => candidate.textContent === text
    );
    if (!found) {
      throw new Error(`no button reading ${text}`);
    }
    return found;
  }

  function location(): string {
    return document.body.querySelector('[data-testid="location"]')!
      .textContent!;
  }

  const dialogNameField = () =>
    document.body.querySelector<HTMLInputElement>(
      '[role="dialog"] input[type="text"]'
    )!;

  const dialogButton = (label: string) =>
    Array.from(
      document.body.querySelectorAll<HTMLButtonElement>(
        '[role="dialog"] button'
      )
    ).find((candidate) => candidate.textContent === label)!;

  function typeInto(input: HTMLInputElement, value: string) {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!;
    act(() => {
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  /** Presses Copy in the open copy dialog and lets the copy settle. */
  async function confirmCopyDialog() {
    await flush();
    await act(async () => {
      dialogButton("Copy").click();
    });
    await flush();
  }

  async function setupPage(rows: unknown[]) {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ status: 404, ok: false, json: async () => ({}) }))
    );
    state.users.loadUserDocuments = () => {};
    state.users.userMap = {};
    listRulesetRows.mockResolvedValue(rows);
    getRulesetRow.mockImplementation(async ({ rulesetId }: { rulesetId: string }) =>
      rulesetId === "other-1" ? otherRow() : ownRow()
    );
    importRuleset.mockResolvedValue("new-row-1");
    copyRuleset.mockResolvedValue("copy-row-1");
    updateRuleset.mockResolvedValue("own-1");
    const view = await renderPage();
    vi.unstubAllGlobals();
    return view;
  }

  function button(
    view: HTMLElement,
    ariaLabel: string
  ): HTMLButtonElement | HTMLAnchorElement {
    const found = Array.from(
      view.querySelectorAll<HTMLButtonElement | HTMLAnchorElement>(
        "button, a"
      )
    ).find((candidate) => candidate.getAttribute("aria-label") === ariaLabel);
    if (!found) {
      throw new Error(`no button labelled ${ariaLabel}`);
    }
    return found;
  }

  async function flush() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  async function pickFile(view: HTMLElement, file: File) {
    const input = view.querySelector(
      'input[aria-label="Import ruleset file"]'
    ) as HTMLInputElement | null;
    if (!input) {
      throw new Error("no import file picker");
    }
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    act(() => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await flush();
  }

  function fileWith(text: string, name = "ruleset.json"): File {
    return new File([text], name, { type: "application/json" });
  }

  function wrapperFile(overrides: Record<string, unknown> = {}): string {
    return JSON.stringify({
      format: "iron-fellowship-ruleset",
      version: 1,
      name: "Replacement Ruleset",
      settings: { actionTotalCap: 11 },
      datasworn: validPackage({
        _id: "own_ruleset",
        title: "Replacement Ruleset",
      }),
      ...overrides,
    });
  }

  function blobText(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });
  }

  it("exports any ruleset as its wrapper file", async () => {
    const view = await setupPage([ownRow(), otherRow()]);

    act(() => {
      button(view, "Export Other Ruleset").click();
    });
    await flush();

    expect(saveAs).toHaveBeenCalledTimes(1);
    expect(saveAs.mock.calls[0][1]).toBe("other-ruleset.ruleset.json");
    const text = await blobText(saveAs.mock.calls[0][0] as Blob);
    expect(JSON.parse(text)).toEqual({
      format: "iron-fellowship-ruleset",
      version: 1,
      name: "Other Ruleset",
      settings: {},
      datasworn: validPackage({ _id: "other_ruleset", title: "Other Ruleset" }),
    });
  });

  it("offers importing over a ruleset only on the caller's own rulesets", async () => {
    const view = await setupPage([
      ownRow(),
      otherRow(),
      ownRow({ id: "orphan-1", name: "Orphan Ruleset", creator: null }),
    ]);

    const labels = Array.from(view.querySelectorAll("button")).map((b) =>
      b.getAttribute("aria-label")
    );
    expect(labels).toContain("Import over Own Ruleset");
    expect(labels).not.toContain("Import over Other Ruleset");
    expect(labels).not.toContain("Import over Orphan Ruleset");
    expect(labels).toContain("Export Other Ruleset");
    expect(labels).toContain("Import as new ruleset");
  });

  it("imports a file as a new ruleset created by the caller", async () => {
    const view = await setupPage([ownRow()]);

    act(() => {
      button(view, "Import as new ruleset").click();
    });
    await pickFile(view, fileWith(wrapperFile()));

    expect(importRuleset).toHaveBeenCalledWith({
      creator: "me",
      name: "Replacement Ruleset",
      package: validPackage({ _id: "own_ruleset", title: "Replacement Ruleset" }),
      settings: { actionTotalCap: 11 },
    });
    expect(updateRuleset).not.toHaveBeenCalled();
  });

  it("imports a file over the caller's own ruleset when the Datasworn id matches", async () => {
    const view = await setupPage([ownRow()]);

    act(() => {
      button(view, "Import over Own Ruleset").click();
    });
    await pickFile(view, fileWith(wrapperFile()));

    expect(updateRuleset).toHaveBeenCalledWith({
      rulesetId: "own-1",
      name: "Replacement Ruleset",
      package: validPackage({ _id: "own_ruleset", title: "Replacement Ruleset" }),
      settings: { actionTotalCap: 11 },
    });
    expect(importRuleset).not.toHaveBeenCalled();
  });

  it("refuses to import over a ruleset when the file's Datasworn id differs", async () => {
    const view = await setupPage([ownRow()]);

    act(() => {
      button(view, "Import over Own Ruleset").click();
    });
    await pickFile(
      view,
      fileWith(
        wrapperFile({
          datasworn: validPackage({ _id: "someone_elses", title: "Other Game" }),
        })
      )
    );

    expect(view.textContent).toContain(
      "import it as a new ruleset instead"
    );
    expect(updateRuleset).not.toHaveBeenCalled();
    expect(importRuleset).not.toHaveBeenCalled();
  });

  it("refuses an invalid Datasworn file with the first problem and saves nothing", async () => {
    const view = await setupPage([ownRow()]);

    act(() => {
      button(view, "Import as new ruleset").click();
    });
    await pickFile(
      view,
      fileWith(wrapperFile({ datasworn: validPackage({ title: 42 }) }))
    );

    expect(view.textContent).toContain("Invalid Datasworn ruleset");
    expect(view.textContent).toContain("title");
    expect(importRuleset).not.toHaveBeenCalled();
    expect(updateRuleset).not.toHaveBeenCalled();
  });

  it("refuses a file that is not JSON and saves nothing", async () => {
    const view = await setupPage([ownRow()]);

    act(() => {
      button(view, "Import as new ruleset").click();
    });
    await pickFile(view, fileWith("{not json"));

    expect(view.textContent).toContain("not valid JSON");
    expect(importRuleset).not.toHaveBeenCalled();
    expect(updateRuleset).not.toHaveBeenCalled();
  });

  // The copy/builder seam (#314): any signed-in user copies any ruleset
  // through the catalogue load, and only a ruleset's creator sees its
  // Open builder action, linking to that ruleset's builder page.
  function actionableLabels(view: HTMLElement): (string | null)[] {
    return Array.from(view.querySelectorAll("button, a")).map((candidate) =>
      candidate.getAttribute("aria-label")
    );
  }

  it("offers Copy on any ruleset and Open builder only on the caller's own rulesets", async () => {
    const view = await setupPage([
      ownRow(),
      otherRow(),
      ownRow({ id: "orphan-1", name: "Orphan Ruleset", creator: null }),
      {
        id: "starforged",
        name: "Starforged",
        creator: null,
        source: "builtin",
        content: null,
        settings: {},
        copied_from: null,
      },
    ]);

    const labels = actionableLabels(view);
    expect(labels).toContain("Copy Own Ruleset");
    expect(labels).toContain("Copy Other Ruleset");
    expect(labels).toContain("Copy Orphan Ruleset");
    expect(labels).toContain("Copy Starforged");
    expect(labels).toContain("Open builder for Own Ruleset");
    expect(labels).not.toContain("Open builder for Other Ruleset");
    expect(labels).not.toContain("Open builder for Orphan Ruleset");
    expect(labels).not.toContain("Open builder for Starforged");

    const openBuilder = button(view, "Open builder for Own Ruleset");
    expect(openBuilder.getAttribute("href")).toBe("/rulesets/own-1/builder");
  });

  it("copies a config-file ruleset with no row, with copied_from left null for the foreign key", async () => {
    // A mounted ruleset the table has no row for yet (#314 review): its
    // content and x-mechanics settings come from the config files
    // through the catalogue load, and copied_from cannot name it --
    // the column references rulesets(id), so a row-less source copies
    // with copied_from null instead of failing the insert.
    const frontierPackage = validPackage({
      _id: "frontier",
      title: "Frontier Ruleset",
      "x-mechanics": { actionTotalCap: 12 },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        const path = String(url);
        if (path.endsWith("/config/rulesets/manifest.json")) {
          return {
            status: 200,
            ok: true,
            json: async () => ({
              version: 1,
              ruleset: {
                id: "frontier",
                path: "/config/rulesets/frontier.json",
                name: "Frontier Ruleset",
                type: "ruleset",
              },
              expansions: [],
            }),
          };
        }
        if (path.endsWith("/config/rulesets/frontier.json")) {
          return {
            status: 200,
            ok: true,
            json: async () => frontierPackage,
          };
        }
        return { status: 404, ok: false, json: async () => ({}) };
      })
    );
    state.users.loadUserDocuments = () => {};
    state.users.userMap = {};
    listRulesetRows.mockResolvedValue([]);
    getRulesetRow.mockResolvedValue(undefined);
    copyRuleset.mockResolvedValue("copy-row-1");
    const view = await renderPage();

    act(() => {
      button(view, "Copy Frontier Ruleset").click();
    });
    await confirmCopyDialog();
    vi.unstubAllGlobals();

    expect(copyRuleset).toHaveBeenCalledWith({
      creator: "me",
      sourceName: "Frontier Ruleset",
      package: frontierPackage,
      settings: { actionTotalCap: 12 },
      copiedFrom: null,
      name: "Copy of Frontier Ruleset",
    });
  });

  it("names the ruleset when the catalogue load behind Copy fails, and saves nothing", async () => {
    const view = await setupPage([ownRow()]);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ status: 404, ok: false, json: async () => ({}) }))
    );
    getRulesetRow.mockRejectedValue(new Error("rulesets request failed: boom"));

    act(() => {
      button(view, "Copy Own Ruleset").click();
    });
    await confirmCopyDialog();
    vi.unstubAllGlobals();

    // The dialog stays open, with the generic message and its reference.
    expect(document.body.textContent).toMatch(
      /Failed to copy ruleset\. \(ref: [^)]+\)/
    );
    expect(copyRuleset).not.toHaveBeenCalled();
    expect(location()).toBe("/");
  });

  it("copies another user's ruleset from the catalogue load, created by the caller", async () => {
    const view = await setupPage([otherRow()]);

    act(() => {
      button(view, "Copy Other Ruleset").click();
    });
    await confirmCopyDialog();

    expect(copyRuleset).toHaveBeenCalledWith({
      creator: "me",
      sourceName: "Other Ruleset",
      package: validPackage({ _id: "other_ruleset", title: "Other Ruleset" }),
      settings: {},
      copiedFrom: "other-1",
      name: "Copy of Other Ruleset",
    });
  });

  // Copy and New ruleset ask for a name and open the new ruleset (#735).
  it("asks for a name when Copy is pressed, filled in as Copy of the ruleset, and copies nothing until confirmed", async () => {
    const view = await setupPage([ownRow()]);

    act(() => {
      button(view, "Copy Own Ruleset").click();
    });
    await flush();

    expect(dialogNameField().value).toBe("Copy of Own Ruleset");
    expect(copyRuleset).not.toHaveBeenCalled();
  });

  it("copies under the name typed in the dialog and opens the new ruleset's page", async () => {
    const view = await setupPage([ownRow()]);

    act(() => {
      button(view, "Copy Own Ruleset").click();
    });
    await flush();
    typeInto(dialogNameField(), "Hearth rules");
    await confirmCopyDialog();

    expect(copyRuleset).toHaveBeenCalledExactlyOnceWith({
      creator: "me",
      sourceName: "Own Ruleset",
      package: validPackage(),
      settings: { actionTotalCap: 12 },
      copiedFrom: "own-1",
      name: "Hearth rules",
    });
    expect(location()).toBe("/rulesets/copy-row-1");
  });

  it("makes a ruleset from the one chosen in New ruleset under the name given, and opens its page", async () => {
    const view = await setupPage([ownRow(), otherRow()]);

    act(() => {
      buttonByText(view, "New ruleset").click();
    });
    await flush();
    const choice = Array.from(
      document.body.querySelectorAll<HTMLInputElement>('input[type="radio"]')
    ).find((radio) => radio.closest("label")?.textContent === "Other Ruleset")!;
    act(() => {
      choice.click();
    });
    typeInto(dialogNameField(), "Saltmere rules");
    await act(async () => {
      dialogButton("Create").click();
    });
    await flush();

    expect(copyRuleset).toHaveBeenCalledExactlyOnceWith({
      creator: "me",
      sourceName: "Other Ruleset",
      package: validPackage({ _id: "other_ruleset", title: "Other Ruleset" }),
      settings: {},
      copiedFrom: "other-1",
      name: "Saltmere rules",
    });
    expect(location()).toBe("/rulesets/copy-row-1");
  });

  it("offers New ruleset as the filled primary and Import as new ruleset outlined beside it", async () => {
    const view = await setupPage([ownRow()]);

    expect(buttonByText(view, "New ruleset").className).toContain(
      "MuiButton-contained"
    );
    expect(button(view, "Import as new ruleset").className).toContain(
      "MuiButton-outlined"
    );
  });

  // Import as new ruleset takes a dropped file through the shared drop
  // target, with exactly the picker's type and size checks (#735).
  async function dropOn(view: HTMLElement, file: File) {
    const zone = view.querySelector(
      '[data-testid="drop-target-zone"]'
    ) as HTMLElement;
    const event = new Event("drop", { bubbles: true, cancelable: true });
    Object.defineProperty(event, "dataTransfer", { value: { files: [file] } });
    act(() => {
      zone.dispatchEvent(event);
    });
    await flush();
  }

  it("imports a dropped ruleset file as a new ruleset, as picking it would", async () => {
    const view = await setupPage([ownRow()]);

    await dropOn(view, fileWith(wrapperFile()));

    expect(importRuleset).toHaveBeenCalledExactlyOnceWith({
      creator: "me",
      name: "Replacement Ruleset",
      package: validPackage({ _id: "own_ruleset", title: "Replacement Ruleset" }),
      settings: { actionTotalCap: 11 },
    });
    expect(updateRuleset).not.toHaveBeenCalled();
  });

  it("imports a dropped file as a new ruleset even after an import-over picker was opened and cancelled", async () => {
    const view = await setupPage([ownRow()]);

    act(() => {
      button(view, "Import over Own Ruleset").click();
    });
    await dropOn(view, fileWith(wrapperFile()));

    expect(importRuleset).toHaveBeenCalledOnce();
    expect(updateRuleset).not.toHaveBeenCalled();
  });

  it("refuses a dropped PNG with the plain reason and imports nothing", async () => {
    const view = await setupPage([ownRow()]);

    await dropOn(view, new File(["x"], "map.png", { type: "image/png" }));

    expect(view.textContent).toContain(
      "That file is a PNG; pick a ruleset file (.json)"
    );
    expect(importRuleset).not.toHaveBeenCalled();
    expect(updateRuleset).not.toHaveBeenCalled();
  });

  it("refuses a dropped file over 25 MB with the plain reason and imports nothing", async () => {
    const view = await setupPage([ownRow()]);
    const big = new File(["x"], "big.json", { type: "application/json" });
    Object.defineProperty(big, "size", { value: 30 * 1024 * 1024 });

    await dropOn(view, big);

    expect(view.textContent).toContain("That file is 30 MB; the limit is 25 MB");
    expect(importRuleset).not.toHaveBeenCalled();
  });

  it("still opens the picker from Import as new ruleset on a click", async () => {
    const view = await setupPage([ownRow()]);
    const input = view.querySelector(
      'input[aria-label="Import ruleset file"]'
    ) as HTMLInputElement;
    const opened = vi.spyOn(input, "click");

    act(() => {
      button(view, "Import as new ruleset").click();
    });

    expect(opened).toHaveBeenCalledOnce();
  });

  // The four panels (#729): the one place for rules. Your rulesets, the
  // built-in and config-file rulesets, other GMs' rulesets, then the
  // expansions the homebrew list page used to list.
  it("shows the four panels in order, each holding its own rows, and each ruleset's name linking to its page", async () => {
    // A config-file ruleset joins from the mounted manifest, so the
    // built-in panel proves it holds config-file rulesets too.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: unknown) => {
        const path = String(url);
        if (path.endsWith("/config/rulesets/manifest.json")) {
          return {
            status: 200,
            ok: true,
            json: async () => ({
              version: 1,
              ruleset: {
                id: "frontier",
                path: "/config/rulesets/frontier.json",
                name: "Frontier Ruleset",
                type: "ruleset",
              },
              expansions: [],
            }),
          };
        }
        return { status: 404, ok: false, json: async () => ({}) };
      })
    );
    state.users.loadUserDocuments = () => {};
    state.users.userMap = {};
    listRulesetRows.mockResolvedValue([
      ownRow(),
      otherRow(),
      ownRow({ id: "orphan-1", name: "Orphan Ruleset", creator: null }),
      {
        id: "classic",
        name: "Ironsworn",
        creator: null,
        source: "builtin",
        content: null,
        settings: {},
        copied_from: null,
      },
    ]);
    getRulesetRow.mockImplementation(async ({ rulesetId }: { rulesetId: string }) =>
      rulesetId === "other-1" ? otherRow() : ownRow()
    );
    const view = await renderPage();
    vi.unstubAllGlobals();

    const panels = Array.from(view.querySelectorAll("section"));
    expect(
      panels.map((panel) => panel.querySelector("h2")?.textContent)
    ).toEqual([
      "Your rulesets",
      "Built-in rulesets",
      "Other GMs' rulesets",
      "Expansions",
    ]);

    // Each panel holds its own rows: yours, the built-in and config-file
    // ones, then the other GMs' (an orphaned ruleset among them).
    expect(panels[0].textContent).toContain("Own Ruleset");
    expect(panels[0].textContent).not.toContain("Other Ruleset");
    expect(panels[1].textContent).toContain("Ironsworn");
    expect(panels[1].textContent).toContain("Frontier Ruleset");
    expect(panels[1].textContent).not.toContain("Own Ruleset");
    expect(panels[2].textContent).toContain("Other Ruleset");
    expect(panels[2].textContent).toContain("Orphan Ruleset");
    expect(panels[2].textContent).not.toContain("Own Ruleset");

    // Each ruleset's name opens its page.
    const nameLink = (name: string) =>
      Array.from(view.querySelectorAll("a")).find(
        (candidate) => candidate.textContent === name
      );
    expect(nameLink("Own Ruleset")?.getAttribute("href")).toBe(
      "/rulesets/own-1"
    );
    expect(nameLink("Ironsworn")?.getAttribute("href")).toBe(
      "/rulesets/classic"
    );
    expect(nameLink("Frontier Ruleset")?.getAttribute("href")).toBe(
      "/rulesets/frontier"
    );
    expect(nameLink("Other Ruleset")?.getAttribute("href")).toBe(
      "/rulesets/other-1"
    );
    expect(nameLink("Orphan Ruleset")?.getAttribute("href")).toBe(
      "/rulesets/orphan-1"
    );
  });

  it("lists the expansions you edit and can view under Expansions, each opening its editor, with New expansion in the panel's title row", async () => {
    state.homebrew.sortedHomebrewCollectionIds = ["exp-1", "exp-2"];
    state.homebrew.collections = {
      "exp-1": {
        base: {
          id: "exp-1",
          type: "expansion",
          title: "My Expansion",
          editors: ["me"],
          viewers: [],
          creator: "me",
          rulesetId: "classic",
        },
      },
      "exp-2": {
        base: {
          id: "exp-2",
          type: "expansion",
          title: "Shared Expansion",
          editors: ["someone-else"],
          viewers: ["me"],
          creator: "someone-else",
          rulesetId: "classic",
        },
      },
    };

    const view = await setupPage([ownRow()]);

    const panels = Array.from(view.querySelectorAll("section"));
    // The find's `!` satisfies the type checker; the expect below is the
    // runtime guard that fails the test when the panel is missing.
    const expansionsPanel = panels.find(
      (panel) => panel.querySelector("h2")?.textContent === "Expansions"
    )!;
    expect(expansionsPanel).toBeDefined();
    // New expansion sits in the panel's title row.
    const newExpansion = Array.from(
      expansionsPanel.querySelectorAll("button")
    ).find((candidate) => candidate.textContent === "New expansion");
    expect(newExpansion).toBeDefined();

    // Each expansion opens its editor, and the summary says whether you
    // edit it or only view it.
    const editorLink = (name: string) =>
      Array.from(expansionsPanel.querySelectorAll("a")).find(
        (candidate) => candidate.textContent === name
      );
    expect(editorLink("My Expansion")?.getAttribute("href")).toBe(
      "/homebrew/exp-1"
    );
    expect(editorLink("Shared Expansion")?.getAttribute("href")).toBe(
      "/homebrew/exp-2"
    );
    expect(expansionsPanel.textContent).toContain("You edit this expansion");
    expect(expansionsPanel.textContent).toContain(
      "You can view this expansion"
    );
  });
});
