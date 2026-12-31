/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { ThemeProvider, createTheme } from "@mui/material";
import { useReferenceMode } from "hooks/useReferenceMode";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Seam under test: the ruleset page's public behaviour (#726), with the
// rules store faked. It loads its ruleset into the store the way the
// Rules page does (no expansions, then setRuleset with its id) inside
// reference mode, shows the content panels, copies under a chosen name
// and opens the copy's page, and shows a plain not-found state for an
// unknown id.

const catalogue = vi.hoisted(() => ({ list: vi.fn(), load: vi.fn() }));
const getRulesetRow = vi.hoisted(() => vi.fn());
const copyRuleset = vi.hoisted(() => vi.fn());
const getRulesetUsage = vi.hoisted(() => vi.fn());
const saveAs = vi.hoisted(() => vi.fn());
const renameRuleset = vi.hoisted(() => vi.fn());
const updateRuleset = vi.hoisted(() => vi.fn());
const deleteRuleset = vi.hoisted(() => vi.fn());
const listRulesetChanges = vi.hoisted(() => vi.fn());
const undoThroughModule = vi.hoisted(() => vi.fn());
const applyThroughModule = vi.hoisted(() => vi.fn());
const restoreThroughModule = vi.hoisted(() => vi.fn());
vi.mock("data/rulesetCatalogue", () => catalogue);
vi.mock("api-calls/rulesets/getRulesetRow", () => ({ getRulesetRow }));
vi.mock("api-calls/rulesets/copyRuleset", () => ({ copyRuleset }));
vi.mock("api-calls/rulesets/getRulesetUsage", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("api-calls/rulesets/getRulesetUsage")
  >()),
  getRulesetUsage,
}));
vi.mock("api-calls/rulesets/renameRuleset", () => ({ renameRuleset }));
vi.mock("api-calls/rulesets/updateRuleset", () => ({ updateRuleset }));
vi.mock("api-calls/rulesets/deleteRuleset", () => ({ deleteRuleset }));
vi.mock("api-calls/rulesets/listRulesetChanges", () => ({
  listRulesetChanges,
}));
// The change module's Undo is the boundary; reading a snapshot from a
// row stays real.
vi.mock("api-calls/rulesets/rulesetChangeModule", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("api-calls/rulesets/rulesetChangeModule")
  >()),
  undo: undoThroughModule,
  apply: applyThroughModule,
  restore: restoreThroughModule,
}));
vi.mock("file-saver", () => ({ saveAs }));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/MarkdownRenderer", () => ({
  MarkdownRenderer: (props: { markdown: string }) => <p>{props.markdown}</p>,
}));
vi.mock("components/features/assets/AssetCard", () => ({
  AssetCard: (props: {
    assetId: string;
    headerActions?: React.ReactNode;
    actions?: React.ReactNode;
  }) => (
    <div>
      {`card ${props.assetId}`}
      {props.headerActions}
      {props.actions}
    </div>
  ),
}));
// The Rules page's displays, stubbed to show whether they sit inside
// reference mode.
vi.mock("components/features/charactersAndCampaigns/MovesSection", () => ({
  MovesSection: () => {
    const isReference = useReferenceMode();
    return <div>{`moves display, reference mode ${isReference}`}</div>;
  },
}));
vi.mock("components/features/charactersAndCampaigns/OracleSection", () => ({
  OracleSection: () => {
    const isReference = useReferenceMode();
    return <div>{`oracles display, reference mode ${isReference}`}</div>;
  },
}));

const setRuleset = vi.fn();
const setExpansionIds = vi.fn();

type TestState = {
  auth: { uid: string };
  appState: Record<string, unknown>;
  rules: Record<string, unknown>;
};
let state: TestState;
vi.mock("stores/store", () => ({
  useStore: (selector: (store: TestState) => unknown) => selector(state),
}));

import { RulesetPage } from "../RulesetPage";

const theme = createTheme({
  palette: {
    darkGrey: {
      light: "#666",
      main: "#444",
      dark: "#222",
      contrastText: "#fff",
    },
  },
  fontFamilyTitle: "serif",
});

function freshState(): TestState {
  return {
    auth: { uid: "me" },
    // The dialog's live region reads the announcement.
    appState: {
      screenReaderAnnouncement: undefined,
      screenReaderAnnouncementId: 0,
    },
    rules: {
      setRuleset,
      setExpansionIds,
      loadedRulesetId: "classic",
      baseRuleset: { _id: "classic", title: "Ironsworn" },
      rulesetSettings: {},
      stats: {
        edge: { label: "edge", description: "Quickness and agility." },
      },
      conditionMeters: {
        health: { label: "health", description: "Your physical condition." },
      },
      moveMaps: {
        moveMap: { "classic/moves/a/one": {}, "classic/moves/a/two": {} },
      },
      oracleMaps: { oracleRollableMap: { "classic/oracles/x/y": {} } },
      assetMaps: {
        assetCollectionMap: {
          "classic/collections/assets/path": {
            _id: "classic/collections/assets/path",
            name: "Path",
            contents: {
              "classic/assets/path/ritualist": {
                _id: "classic/assets/path/ritualist",
              },
            },
          },
        },
      },
    },
  };
}

const IRONSWORN = {
  id: "classic",
  name: "Ironsworn",
  source: "built-in",
  hasRow: true,
  creator: null,
};
const OWN = {
  id: "own-1",
  name: "Hearth rules",
  source: "user",
  hasRow: true,
  creator: "me",
};

function Where() {
  const location = useLocation();
  return <p data-testid={"where"}>{location.pathname}</p>;
}

describe("RulesetPage", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  beforeEach(() => {
    state = freshState();
    setRuleset.mockResolvedValue(undefined);
    catalogue.list.mockResolvedValue([IRONSWORN, OWN]);
    getRulesetRow.mockResolvedValue({ id: "classic", copied_from: null });
    listRulesetChanges.mockResolvedValue([]);
    getRulesetUsage.mockResolvedValue({
      campaigns: { named: [], others: 0 },
      characters: { named: [], others: 0 },
      asset: null,
    });
    catalogue.load.mockResolvedValue({
      id: "classic",
      name: "Ironsworn",
      package: { _id: "classic" },
      settings: {},
    });
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    vi.clearAllMocks();
  });

  async function renderAt(path: string) {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <MemoryRouter initialEntries={[path]}>
            <Where />
            <Routes>
              <Route path={"/rulesets"} element={<p>the Rulesets list</p>} />
              <Route path={"/rulesets/:rulesetId"} element={<RulesetPage />} />
            </Routes>
          </MemoryRouter>
        </ThemeProvider>
      );
    });
    await settle();
    return container;
  }

  async function settle() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  const button = (label: string) =>
    Array.from(document.body.querySelectorAll("button, a")).find(
      (candidate) => candidate.textContent === label
    ) as HTMLElement | undefined;

  it("clears the expansions, then loads its id into the store, inside reference mode", async () => {
    const calls: string[] = [];
    setExpansionIds.mockImplementation(() => calls.push("setExpansionIds"));
    setRuleset.mockImplementation(async (id: string) => {
      calls.push(`setRuleset ${id}`);
    });

    const view = await renderAt("/rulesets/classic");

    expect(setExpansionIds).toHaveBeenCalledExactlyOnceWith([]);
    expect(setRuleset).toHaveBeenCalledExactlyOnceWith("classic");
    expect(calls).toEqual(["setExpansionIds", "setRuleset classic"]);
    expect(view.textContent).toContain("moves display, reference mode true");
  });

  it("shows the header, three tabs with counts and the Stats and Settings panels", async () => {
    const view = await renderAt("/rulesets/classic");

    expect(view.querySelector("h1")?.textContent).toBe("Ironsworn");
    expect(view.textContent).toContain("Built-in");
    expect(button("Rulesets")).toBeTruthy();
    const tabs = Array.from(view.querySelectorAll('[role="tab"]')).map(
      (tab) => tab.textContent
    );
    expect(tabs).toEqual(["Moves (2)", "Oracle tables (1)", "Assets (1)"]);
    expect(view.textContent).toContain("Stats and condition meters");
    expect(view.textContent).toContain("Quickness and agility.");
    expect(view.textContent).toContain("Your physical condition.");
    expect(view.textContent).toContain(
      "Momentum burn: on; momentum runs from −6 to 10 and starts at 2"
    );
    expect(view.textContent).not.toMatch(/[{}"]/);
  });

  it("switches tabs to the oracle display and the asset cards by collection", async () => {
    const view = await renderAt("/rulesets/classic");

    await act(async () => {
      (button("Oracle tables (1)") as HTMLElement).click();
    });
    expect(view.textContent).toContain("oracles display, reference mode true");

    await act(async () => {
      (button("Assets (1)") as HTMLElement).click();
    });
    expect(view.querySelector("h3")?.textContent).toBe("Path");
    expect(view.textContent).toContain("card classic/assets/path/ritualist");
  });

  it("offers Copy, Export and no Open builder to someone who did not make the ruleset", async () => {
    await renderAt("/rulesets/classic");

    expect(button("Copy")).toBeTruthy();
    expect(button("Export")).toBeTruthy();
    expect(button("Open builder")).toBeUndefined();
  });

  it("offers the creator Open builder, to the builder's address", async () => {
    catalogue.list.mockResolvedValue([IRONSWORN, OWN]);
    getRulesetRow.mockResolvedValue({ id: "own-1", copied_from: "classic" });
    const view = await renderAt("/rulesets/own-1");

    const builder = button("Open builder") as HTMLAnchorElement;
    expect(builder.getAttribute("href")).toBe("/rulesets/own-1/builder");
    expect(view.textContent).toContain("Copy of Ironsworn");
  });

  it("asks for a name prefilled Copy of the ruleset, copies under the chosen one and opens the copy's page", async () => {
    copyRuleset.mockResolvedValue("copy-9");
    const view = await renderAt("/rulesets/classic");
    // Once the copy is saved, the catalogue lists it under the chosen name.
    catalogue.list.mockResolvedValue([
      IRONSWORN,
      { ...OWN, id: "copy-9", name: "Hearth rules" },
    ]);
    getRulesetRow.mockResolvedValue({ id: "copy-9", copied_from: "classic" });

    await act(async () => {
      (button("Copy") as HTMLElement).click();
    });
    const field = document.body.querySelector("input") as HTMLInputElement;
    expect(field.value).toBe("Copy of Ironsworn");

    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value"
    )!.set!;
    act(() => {
      setter.call(field, "Hearth rules");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const dialogCopy = Array.from(document.body.querySelectorAll("button"))
      .filter((candidate) => candidate.textContent === "Copy")
      .pop() as HTMLElement;
    await act(async () => {
      dialogCopy.click();
    });
    await settle();

    expect(copyRuleset).toHaveBeenCalledExactlyOnceWith({
      creator: "me",
      sourceName: "Ironsworn",
      package: { _id: "classic" },
      settings: {},
      copiedFrom: "classic",
      name: "Hearth rules",
    });
    expect(
      document.body.querySelector('[data-testid="where"]')?.textContent
    ).toBe("/rulesets/copy-9");
    // The keyed body loads the copy's ruleset into the store afresh.
    expect(setRuleset).toHaveBeenLastCalledWith("copy-9");
    expect(view.querySelector("h1")?.textContent).toBe("Hearth rules");
    expect(view.textContent).toContain("Copy of Ironsworn");
  });

  it("keeps the Copy dialog open, showing the generic failure with its reference, when the copy is rejected", async () => {
    copyRuleset.mockRejectedValue(new Error("rulesets_pkey leaked"));
    const view = await renderAt("/rulesets/classic");

    await act(async () => {
      (button("Copy") as HTMLElement).click();
    });
    const dialogCopy = Array.from(document.body.querySelectorAll("button"))
      .filter((candidate) => candidate.textContent === "Copy")
      .pop() as HTMLElement;
    await act(async () => {
      dialogCopy.click();
    });
    await settle();

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toMatch(
      /Failed to copy ruleset\. \(ref: [A-Z0-9]{6}\)/
    );
    expect(dialog?.textContent).not.toContain("rulesets_pkey");
    expect(view.textContent).not.toContain("rulesets_pkey");
    expect(
      document.body.querySelector('[data-testid="where"]')?.textContent
    ).toBe("/rulesets/classic");
  });

  it("shows a plain not-found state with a link to Rulesets for an unknown id, and loads nothing", async () => {
    const view = await renderAt("/rulesets/nope");

    expect(view.textContent).toContain("Ruleset not found");
    const link = button("Rulesets") as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/rulesets");
    expect(setRuleset).not.toHaveBeenCalled();
    expect(setExpansionIds).not.toHaveBeenCalled();
    expect(view.querySelector('[role="tab"]')).toBeNull();
  });

  it("says generically, with a reference, when the ruleset's rules cannot load", async () => {
    setRuleset.mockRejectedValue(new Error("secret table name leaked"));
    const view = await renderAt("/rulesets/classic");

    expect(view.textContent).toMatch(
      /This ruleset could not be loaded\. \(ref: [A-Z0-9]{6}\)/
    );
    expect(view.textContent).not.toContain("secret table name");
    expect(view.querySelector('[role="tab"]')).toBeNull();
  });
  // The creator manages the ruleset from its page (#736): a pencil that
  // renames in place, and the History panel with Undo.
  describe("the creator's rename and history", () => {
    const OWN_ROW = {
      id: "own-1",
      copied_from: null,
      content: { _id: "hearth", moves: {} },
      settings: {},
      updated_at: "2026-12-27T09:00:00.000Z",
    };
    const CHANGES = [
      {
        id: "c2",
        change: {
          kind: "oracle-table",
          operation: "edit",
          targetId: "oracle_rollable:hearth/rumours",
          object: { name: "Harbour Rumours" },
        },
        before: { name: "Harbour Gossip" },
        after: { name: "Harbour Rumours" },
        undone: false,
        undoOf: null,
        appliedBy: "me",
        createdAt: "2026-12-26T14:00:00.000Z",
      },
      {
        id: "c1",
        change: {
          kind: "move",
          operation: "add",
          targetId: "move:hearth/sea/read_the_tides",
          object: { name: "Read the Tides" },
        },
        before: null,
        after: { name: "Read the Tides" },
        undone: true,
        undoOf: null,
        appliedBy: "me",
        createdAt: "2026-12-26T13:00:00.000Z",
      },
    ];

    function typeInto(field: HTMLInputElement, value: string) {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value"
      )!.set!;
      act(() => {
        setter.call(field, value);
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }

    const pencil = () =>
      document.body.querySelector('button[aria-label="Rename ruleset"]');

    it("shows the pencil, Open builder and Export to the creator only", async () => {
      getRulesetRow.mockResolvedValue(OWN_ROW);
      await renderAt("/rulesets/own-1");
      expect(pencil()).not.toBeNull();
      expect(button("Open builder")).toBeTruthy();
      expect(button("Export")).toBeTruthy();
      act(() => root?.unmount());
      container?.remove();

      await renderAt("/rulesets/classic");
      expect(pencil()).toBeNull();
    });

    it("renames in place, writing only the name, and shows the new name", async () => {
      getRulesetRow.mockResolvedValue(OWN_ROW);
      renameRuleset.mockResolvedValue({
        id: "own-1",
        name: "Hearth rules v2",
        updatedAt: "2026-12-27T10:00:00.000Z",
      });
      const view = await renderAt("/rulesets/own-1");

      await act(async () => {
        (pencil() as HTMLElement).click();
      });
      const field = view.querySelector("input") as HTMLInputElement;
      expect(field.value).toBe("Hearth rules");
      typeInto(field, "  Hearth rules v2 ");
      await act(async () => {
        (button("Save") as HTMLElement).click();
      });
      await settle();

      expect(renameRuleset).toHaveBeenCalledExactlyOnceWith({
        rulesetId: "own-1",
        name: "Hearth rules v2",
      });
      expect(view.querySelector("h1")?.textContent).toBe("Hearth rules v2");
      expect(view.querySelector('input:not([type="file"])')).toBeNull();
    });

    it("cancels a rename without writing anything", async () => {
      getRulesetRow.mockResolvedValue(OWN_ROW);
      const view = await renderAt("/rulesets/own-1");

      await act(async () => {
        (pencil() as HTMLElement).click();
      });
      await act(async () => {
        (button("Cancel") as HTMLElement).click();
      });

      expect(renameRuleset).not.toHaveBeenCalled();
      expect(view.querySelector("h1")?.textContent).toBe("Hearth rules");
    });

    it("says generically, with a reference, when the rename fails, and keeps the old name", async () => {
      getRulesetRow.mockResolvedValue(OWN_ROW);
      renameRuleset.mockRejectedValue(new Error("rulesets_pkey leaked"));
      const view = await renderAt("/rulesets/own-1");

      await act(async () => {
        (pencil() as HTMLElement).click();
      });
      typeInto(view.querySelector("input") as HTMLInputElement, "Other");
      await act(async () => {
        (button("Save") as HTMLElement).click();
      });
      await settle();

      expect(view.textContent).toMatch(
        /Could not rename this ruleset\. \(ref: [A-Z0-9]{6}\)/
      );
      expect(view.textContent).not.toContain("rulesets_pkey");
      expect(view.querySelector("input")).not.toBeNull();
    });

    it("lists the ruleset's changes in a History panel after Settings, and none for anyone else", async () => {
      getRulesetRow.mockResolvedValue(OWN_ROW);
      listRulesetChanges.mockResolvedValue(CHANGES);
      const view = await renderAt("/rulesets/own-1");

      expect(listRulesetChanges).toHaveBeenCalledWith({ rulesetId: "own-1" });
      const headings = Array.from(view.querySelectorAll("h2")).map(
        (heading) => heading.textContent
      );
      expect(headings.indexOf("History")).toBeGreaterThan(
        headings.indexOf("Settings")
      );
      expect(view.textContent).toContain(
        "Edited the oracle table Harbour Rumours"
      );
      expect(view.textContent).toContain("Added the move Read the Tides");
      act(() => root?.unmount());
      container?.remove();
      listRulesetChanges.mockClear();

      const other = await renderAt("/rulesets/classic");
      expect(other.textContent).not.toContain("History");
      expect(listRulesetChanges).not.toHaveBeenCalled();
    });

    it("undoes through the change module, then loads the ruleset into the store again", async () => {
      getRulesetRow.mockResolvedValue(OWN_ROW);
      listRulesetChanges.mockResolvedValue(CHANGES);
      undoThroughModule.mockResolvedValue({
        snapshot: {
          content: { _id: "hearth", moves: {} },
          settings: {},
          updatedAt: "2026-12-27T11:00:00.000Z",
        },
        changeId: "c3",
      });
      const view = await renderAt("/rulesets/own-1");
      expect(setRuleset).toHaveBeenCalledTimes(1);

      await act(async () => {
        (
          view.querySelector(
            'button[aria-label="Undo Harbour Rumours"]'
          ) as HTMLElement
        ).click();
      });
      await settle();

      expect(undoThroughModule).toHaveBeenCalledTimes(1);
      const [calledSnapshot, calledRecorded, options] =
        undoThroughModule.mock.calls[0] ?? [];
      expect(calledSnapshot).toEqual({
        content: OWN_ROW.content,
        settings: {},
        updatedAt: OWN_ROW.updated_at,
      });
      expect(calledRecorded).toEqual(CHANGES[0]);
      expect(options.rulesetId).toBe("own-1");
      // The page's displays refresh: the store loads this id again.
      expect(setRuleset).toHaveBeenCalledTimes(2);
      expect(setRuleset).toHaveBeenLastCalledWith("own-1");
      // The history reads again against the moved snapshot.
      expect(listRulesetChanges).toHaveBeenCalledTimes(2);
    });
  });

  // Where the ruleset is used (#728): its creator reads the notice under
  // the header; nobody else is even asked.
  describe("the usage notice", () => {
    it("tells the creator of a ruleset one campaign plays by", async () => {
      getRulesetUsage.mockResolvedValue({
        campaigns: { named: [], others: 1 },
        characters: { named: [], others: 0 },
        asset: null,
      });

      const view = await renderAt("/rulesets/own-1");

      expect(getRulesetUsage).toHaveBeenCalledExactlyOnceWith({
        rulesetId: "own-1",
      });
      expect(view.textContent).toContain(
        "1 campaign uses this ruleset; changes apply to it"
      );
    });

    it("names the creator's campaign and counts the others", async () => {
      getRulesetUsage.mockResolvedValue({
        campaigns: {
          named: [{ id: "c1", name: "Saltmere sessions" }],
          others: 2,
        },
        characters: { named: [], others: 0 },
        asset: null,
      });

      const view = await renderAt("/rulesets/own-1");

      expect(view.textContent).toContain(
        "3 campaigns use this ruleset; changes apply to them"
      );
      expect(view.textContent).toContain(
        "Saltmere sessions and 2 other campaigns"
      );
    });

    it("shows no notice when no campaign plays by it", async () => {
      const view = await renderAt("/rulesets/own-1");

      expect(view.textContent).not.toContain("uses this ruleset");
      expect(view.textContent).not.toContain("use this ruleset");
    });

    it("does not ask, or show a notice, to anyone but the creator", async () => {
      getRulesetUsage.mockResolvedValue({
        campaigns: { named: [], others: 4 },
        characters: { named: [], others: 0 },
        asset: null,
      });

      const view = await renderAt("/rulesets/classic");

      expect(getRulesetUsage).not.toHaveBeenCalled();
      expect(view.textContent).not.toContain("this ruleset; changes apply");
    });

    it("shows the page without a notice when the usage cannot be read", async () => {
      getRulesetUsage.mockRejectedValue(new Error("refused"));

      const view = await renderAt("/rulesets/own-1");

      expect(view.querySelector("h1")?.textContent).toBe("Hearth rules");
      expect(view.textContent).not.toContain("this ruleset; changes apply");
    });
  });
  // The creator's More actions menu (#761): Import over, taking a dropped
  // file as well as the picker's, and Delete, which names who uses the
  // ruleset before refusing.
  describe("the creator's More actions menu", () => {
    const OWN_ROW = {
      id: "own-1",
      copied_from: null,
      content: { _id: "hearth", moves: {} },
      settings: {},
      updated_at: "2026-12-27T09:00:00.000Z",
    };

    function hearthPackage() {
      return {
        _id: "hearth",
        type: "ruleset",
        datasworn_version: "0.3.0",
        title: "Hearth rules",
        url: "https://example.com/hearth",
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
      };
    }

    function exportedFile(
      datasworn: Record<string, unknown> = hearthPackage()
    ) {
      return new File(
        [
          JSON.stringify({
            format: "iron-fellowship-ruleset",
            version: 1,
            name: "Hearth rules, revised",
            settings: { actionTotalCap: 11 },
            datasworn,
          }),
        ],
        "hearth.ruleset.json",
        { type: "application/json" }
      );
    }

    beforeEach(() => {
      getRulesetRow.mockResolvedValue(OWN_ROW);
      updateRuleset.mockResolvedValue("own-1");
      deleteRuleset.mockResolvedValue("deleted");
      catalogue.load.mockResolvedValue({
        id: "own-1",
        name: "Hearth rules",
        package: { _id: "hearth" },
        settings: {},
      });
    });

    const moreButton = () =>
      document.body.querySelector(
        'button[aria-label="More actions"]'
      ) as HTMLElement | null;

    async function openMenu() {
      await act(async () => {
        moreButton()?.click();
      });
    }

    const menuItem = (name: string) =>
      Array.from(document.body.querySelectorAll('[role="menuitem"]')).find(
        (candidate) => candidate.textContent === name
      ) as HTMLElement | undefined;

    const dialogButton = (name: string) =>
      Array.from(document.body.querySelectorAll('[role="dialog"] button')).find(
        (candidate) => candidate.textContent === name
      ) as HTMLElement | undefined;

    async function dropOnMoreActions(file: File) {
      const zone = document.body.querySelector(
        '[data-testid="drop-target-zone"]'
      ) as HTMLElement;
      const event = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", {
        value: { files: [file] },
      });
      act(() => {
        zone.dispatchEvent(event);
      });
      await settle();
      await settle();
    }

    async function pickFile(file: File) {
      const input = document.body.querySelector(
        'input[aria-label="Import over ruleset file"]'
      ) as HTMLInputElement;
      Object.defineProperty(input, "files", {
        value: [file],
        configurable: true,
      });
      act(() => {
        input.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await settle();
      await settle();
    }

    it("offers no More actions to anyone but the creator", async () => {
      await renderAt("/rulesets/classic");

      expect(moreButton()).toBeNull();
    });

    it("holds Import over, then a divider, then Delete in red", async () => {
      await renderAt("/rulesets/own-1");
      await openMenu();

      const items = Array.from(
        document.body.querySelectorAll('[role="menu"] > *')
      ).map((node) =>
        node.tagName === "HR" ? "separator" : node.getAttribute("role")
      );
      expect(items).toEqual(["menuitem", "separator", "menuitem"]);
      expect(menuItem("Import over")).toBeTruthy();
      const remove = menuItem("Delete") as HTMLElement;
      expect(remove).toBeTruthy();
      expect(getComputedStyle(remove).color).not.toBe(
        getComputedStyle(menuItem("Import over") as HTMLElement).color
      );
    });

    it("replaces the content from a picked file and loads the ruleset into the store again", async () => {
      const view = await renderAt("/rulesets/own-1");
      expect(setRuleset).toHaveBeenCalledTimes(1);

      await pickFile(exportedFile());

      expect(updateRuleset).toHaveBeenCalledExactlyOnceWith({
        rulesetId: "own-1",
        name: "Hearth rules, revised",
        package: hearthPackage(),
        settings: { actionTotalCap: 11 },
      });
      expect(setRuleset).toHaveBeenCalledTimes(2);
      expect(setRuleset).toHaveBeenLastCalledWith("own-1");
      expect(view.querySelector("h1")?.textContent).toBe(
        "Hearth rules, revised"
      );
    });

    it("takes a dropped file the same way, over the ruleset", async () => {
      await renderAt("/rulesets/own-1");

      await dropOnMoreActions(exportedFile());

      expect(updateRuleset).toHaveBeenCalledExactlyOnceWith({
        rulesetId: "own-1",
        name: "Hearth rules, revised",
        package: hearthPackage(),
        settings: { actionTotalCap: 11 },
      });
      expect(setRuleset).toHaveBeenLastCalledWith("own-1");
    });

    it("names the reason a dropped file is refused, and imports nothing", async () => {
      const view = await renderAt("/rulesets/own-1");

      await dropOnMoreActions(
        new File(["x"], "map.png", { type: "image/png" })
      );
      expect(view.textContent).toContain(
        "That file is a PNG; pick a ruleset file (.json)"
      );

      const big = new File(["x"], "big.json", { type: "application/json" });
      Object.defineProperty(big, "size", { value: 30 * 1024 * 1024 });
      await dropOnMoreActions(big);
      expect(view.textContent).toContain(
        "That file is 30 MB; the limit is 25 MB"
      );
      expect(updateRuleset).not.toHaveBeenCalled();
    });

    it("refuses a file for a different ruleset and saves nothing", async () => {
      const view = await renderAt("/rulesets/own-1");

      await pickFile(
        exportedFile({ ...hearthPackage(), _id: "someone_elses" })
      );

      expect(view.textContent).toContain("import it as a new ruleset instead");
      expect(updateRuleset).not.toHaveBeenCalled();
      expect(setRuleset).toHaveBeenCalledTimes(1);
    });

    it("refuses a file that is not JSON with the first problem", async () => {
      const view = await renderAt("/rulesets/own-1");

      await pickFile(new File(["{not json"], "x.json"));

      expect(view.textContent).toContain("not valid JSON");
      expect(updateRuleset).not.toHaveBeenCalled();
    });

    it("refuses Delete on a ruleset in use, naming who uses it, and deletes nothing", async () => {
      getRulesetUsage.mockResolvedValue({
        campaigns: {
          named: [{ id: "c1", name: "Saltmere sessions" }],
          others: 2,
        },
        characters: {
          named: [{ id: "h1", name: "Mara", campaignId: null }],
          others: 1,
        },
        asset: null,
      });
      await renderAt("/rulesets/own-1");
      getRulesetUsage.mockClear();

      await openMenu();
      await act(async () => {
        menuItem("Delete")?.click();
      });
      await settle();

      expect(getRulesetUsage).toHaveBeenCalledExactlyOnceWith({
        rulesetId: "own-1",
      });
      const dialog = document.body.querySelector('[role="dialog"]');
      expect(dialog?.textContent).toContain(
        "Saltmere sessions and 2 other campaigns use this ruleset."
      );
      expect(dialog?.textContent).toContain(
        "Mara and 1 other character also use it."
      );
      expect(
        Array.from(dialog?.querySelectorAll("button") ?? []).map(
          (candidate) => candidate.textContent
        )
      ).toEqual(["OK"]);
      expect(deleteRuleset).not.toHaveBeenCalled();
    });

    it("confirms Delete on an unused ruleset, deletes it and returns to Rulesets", async () => {
      await renderAt("/rulesets/own-1");

      await openMenu();
      await act(async () => {
        menuItem("Delete")?.click();
      });
      await settle();
      expect(deleteRuleset).not.toHaveBeenCalled();
      expect(dialogButton("Cancel")).toBeTruthy();

      await act(async () => {
        dialogButton("Delete")?.click();
      });
      await settle();

      expect(deleteRuleset).toHaveBeenCalledExactlyOnceWith({
        rulesetId: "own-1",
      });
      expect(
        document.body.querySelector('[data-testid="where"]')?.textContent
      ).toBe("/rulesets");
    });

    it("cancels the confirmation without deleting", async () => {
      await renderAt("/rulesets/own-1");

      await openMenu();
      await act(async () => {
        menuItem("Delete")?.click();
      });
      await settle();
      await act(async () => {
        dialogButton("Cancel")?.click();
      });
      await settle();

      expect(deleteRuleset).not.toHaveBeenCalled();
      expect(
        document.body.querySelector('[data-testid="where"]')?.textContent
      ).toBe("/rulesets/own-1");
    });

    it("keeps the database's refusal as the last word, saying plainly that the ruleset is still in use", async () => {
      deleteRuleset.mockResolvedValue("in-use");
      await renderAt("/rulesets/own-1");

      await openMenu();
      await act(async () => {
        menuItem("Delete")?.click();
      });
      await settle();
      await act(async () => {
        dialogButton("Delete")?.click();
      });
      await settle();

      // The confirmation may still be fading out; the refusal is open.
      expect(
        Array.from(document.body.querySelectorAll('[role="dialog"]'))
          .map((dialog) => dialog.textContent)
          .join(" ")
      ).toContain("A campaign or character still uses this ruleset.");
      expect(
        document.body.querySelector('[data-testid="where"]')?.textContent
      ).toBe("/rulesets/own-1");
    });

    it("confirms anyway when the usage cannot be read, and says generically, with a reference, when the delete fails", async () => {
      getRulesetUsage.mockRejectedValue(new Error("refused"));
      deleteRuleset.mockRejectedValue(new Error("rulesets_pkey leaked"));
      const view = await renderAt("/rulesets/own-1");

      await openMenu();
      await act(async () => {
        menuItem("Delete")?.click();
      });
      await settle();
      await act(async () => {
        dialogButton("Delete")?.click();
      });
      await settle();

      expect(view.textContent).toMatch(
        /Could not delete this ruleset\. \(ref: [A-Z0-9]{6}\)/
      );
      expect(view.textContent).not.toContain("rulesets_pkey");
    });
  });

  // Removing an asset (#739): the holder read failing must refuse
  // dismissably -- the creator can always close, and nothing is removed.
  describe("removing an asset by hand", () => {
    const ASSET_ROW = {
      id: "own-1",
      copied_from: null,
      content: {
        _id: "hearth",
        assets: {
          path: {
            _id: "asset_collection:hearth/path",
            name: "Path",
            contents: {
              ritualist: {
                _id: "asset:hearth/path/ritualist",
                type: "asset",
                name: "Ritualist",
                abilities: [],
                options: {},
                controls: {},
              },
            },
          },
        },
      },
      settings: {},
      updated_at: "2026-12-27T09:00:00.000Z",
    };

    const dialogButton = (name: string) =>
      Array.from(document.body.querySelectorAll('[role="dialog"] button')).find(
        (candidate) => candidate.textContent === name
      ) as HTMLElement | undefined;

    async function renderWithAsset(retired = false) {
      state.rules.assetMaps = {
        assetCollectionMap: {
          "hearth/collections/assets/path": {
            _id: "asset_collection:hearth/path",
            name: "Path",
            contents: {
              ritualist: { _id: "asset:hearth/path/ritualist" },
            },
          },
        },
        assetMap: {
          "asset:hearth/path/ritualist": {
            _id: "asset:hearth/path/ritualist",
            name: "Ritualist",
          },
        },
      };
      getRulesetRow.mockResolvedValue(
        retired
          ? {
              ...ASSET_ROW,
              settings: { retiredAssets: ["asset:hearth/path/ritualist"] },
            }
          : ASSET_ROW,
      );
      const view = await renderAt("/rulesets/own-1");
      await act(async () => {
        (button("Assets (1)") as HTMLElement).click();
      });
      await settle();
      return view;
    }

    it("refuses dismissably, removing nothing, when who holds the asset cannot be read", async () => {
      getRulesetUsage.mockImplementation(
        async (params: { assetId?: string }) => {
          if (params.assetId) throw new Error("refused");
          return {
            campaigns: { named: [], others: 0 },
            characters: { named: [], others: 0 },
            asset: null,
          };
        }
      );
      await renderWithAsset();

      await act(async () => {
        document
          .body.querySelector('button[aria-label="Remove Ritualist"]')
          ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await settle();
      await settle();

      expect(getRulesetUsage).toHaveBeenCalledWith({
        rulesetId: "own-1",
        assetId: "asset:hearth/path/ritualist",
      });
      const dialog = document.body.querySelector('[role="dialog"]');
      expect(dialog?.textContent).toContain(
        "Could not read who holds this asset. Nothing was removed."
      );
      expect(dialogButton("Remove")).toBeUndefined();
      const ok = dialogButton("OK");
      expect(ok).toBeTruthy();
      expect((ok as HTMLButtonElement).disabled).toBe(false);

      await act(async () => {
        ok?.click();
      });
      await settle();
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
      // The asset was never removed: its card and buttons stand.
      expect(
        document.body.querySelector('button[aria-label="Remove Ritualist"]')
      ).toBeTruthy();
    });

    it("confirms retiring a held asset in the holder's name, through the module (#772)", async () => {
      getRulesetUsage.mockImplementation(
        async (params: { assetId?: string }) => {
          const lists = {
            campaigns: { named: [], others: 0 },
            characters: { named: [], others: 0 },
          };
          return params.assetId
            ? {
                ...lists,
                asset: {
                  campaigns: { named: [], others: 0 },
                  characters: {
                    named: [{ id: "h1", name: "Mara", campaignId: null }],
                    others: 0,
                  },
                },
              }
            : { ...lists, asset: null };
        }
      );
      applyThroughModule.mockResolvedValue({
        snapshot: {
          content: ASSET_ROW.content,
          settings: { retiredAssets: ["asset:hearth/path/ritualist"] },
          updatedAt: "2026-12-27T10:00:00.000Z",
        },
        changeId: "retire-1",
      });
      await renderWithAsset();

      await act(async () => {
        document
          .body.querySelector('button[aria-label="Remove Ritualist"]')
          ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await settle();
      await settle();

      const dialog = document.body.querySelector('[role="dialog"]');
      expect(dialog?.textContent).toContain("Remove Ritualist?");
      expect(dialog?.textContent).toContain("Mara holds Ritualist.");
      expect(dialog?.textContent).toContain(
        "Mara keeps Ritualist; no one else can pick it."
      );
      expect(dialogButton("OK")).toBeUndefined();
      const retire = dialogButton("Retire");
      expect(retire).toBeTruthy();

      await act(async () => {
        retire?.click();
      });
      await settle();
      await settle();

      // The remove goes through the module, which retires a held asset;
      // the page then refreshes its displays through setRuleset.
      expect(applyThroughModule).toHaveBeenCalledTimes(1);
      const [, change] = applyThroughModule.mock.calls[0] ?? [];
      expect(change).toMatchObject({
        kind: "asset",
        operation: "remove",
        targetId: "asset:hearth/path/ritualist",
      });
      expect(setRuleset).toHaveBeenCalledWith("own-1");
      // The retired asset is listed apart under Retired, with Restore.
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
      expect(document.body.textContent).toContain("Retired");
      expect(button("Restore")).toBeTruthy();
    });

    it("restores a retired asset through the module and lists it with the rest again (#772)", async () => {
      restoreThroughModule.mockResolvedValue({
        snapshot: {
          content: ASSET_ROW.content,
          settings: { retiredAssets: [] },
          updatedAt: "2026-12-27T11:00:00.000Z",
        },
        changeId: "restore-1",
      });
      const view = await renderWithAsset(true);

      const retiredHeading = Array.from(view.querySelectorAll("h3")).find(
        (heading) => heading.textContent === "Retired"
      );
      expect(retiredHeading).toBeTruthy();
      expect(view.textContent).toContain("card asset:hearth/path/ritualist");
      // A retired card also offers Remove beside Restore (#762).
      expect(
        document.body.querySelector('button[aria-label="Remove Ritualist"]')
      ).toBeTruthy();

      await act(async () => {
        button("Restore")?.click();
      });
      await settle();
      await settle();

      expect(restoreThroughModule).toHaveBeenCalledTimes(1);
      const [, assetId, options] = restoreThroughModule.mock.calls[0] ?? [];
      expect(assetId).toBe("asset:hearth/path/ritualist");
      expect(options).toMatchObject({ rulesetId: "own-1" });
      expect(setRuleset).toHaveBeenCalledWith("own-1");
      expect(
        Array.from(view.querySelectorAll("h3")).some(
          (heading) => heading.textContent === "Retired"
        )
      ).toBe(false);
      expect(
        document.body.querySelector('button[aria-label="Remove Ritualist"]')
      ).toBeTruthy();
    });

    it("refuses removing a held retired asset, naming the holder and deleting nothing (#762)", async () => {
      getRulesetUsage.mockImplementation(
        async (params: { assetId?: string }) => {
          const lists = {
            campaigns: { named: [], others: 0 },
            characters: { named: [], others: 0 },
          };
          return params.assetId
            ? {
                ...lists,
                asset: {
                  campaigns: { named: [], others: 0 },
                  characters: {
                    named: [{ id: "h1", name: "Mara", campaignId: null }],
                    others: 0,
                  },
                },
              }
            : { ...lists, asset: null };
        }
      );
      await renderWithAsset(true);

      await act(async () => {
        document
          .body.querySelector('button[aria-label="Remove Ritualist"]')
          ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await settle();
      await settle();

      const dialog = document.body.querySelector('[role="dialog"]');
      expect(dialog?.textContent).toContain("Can't remove Ritualist");
      expect(dialog?.textContent).toContain("Mara holds Ritualist.");
      expect(dialogButton("Remove")).toBeUndefined();
      const ok = dialogButton("OK");
      expect(ok).toBeTruthy();

      await act(async () => {
        ok?.click();
      });
      await settle();

      expect(applyThroughModule).not.toHaveBeenCalled();
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
      // Nothing was deleted: the card still stands under Retired.
      expect(
        Array.from(document.body.querySelectorAll("h3")).some(
          (heading) => heading.textContent === "Retired"
        )
      ).toBe(true);
      expect(button("Restore")).toBeTruthy();
    });

    it("removing an unheld retired asset deletes it through the module and it leaves Retired (#762)", async () => {
      getRulesetUsage.mockResolvedValue({
        campaigns: { named: [], others: 0 },
        characters: { named: [], others: 0 },
        asset: {
          campaigns: { named: [], others: 0 },
          characters: { named: [], others: 0 },
        },
      });
      applyThroughModule.mockResolvedValue({
        snapshot: {
          content: ASSET_ROW.content,
          settings: {},
          updatedAt: "2026-12-27T12:00:00.000Z",
        },
        changeId: "remove-1",
      });
      const view = await renderWithAsset(true);

      await act(async () => {
        document
          .body.querySelector('button[aria-label="Remove Ritualist"]')
          ?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      await settle();
      await settle();

      const dialog = document.body.querySelector('[role="dialog"]');
      expect(dialog?.textContent).toContain("Remove Ritualist?");
      const remove = dialogButton("Remove");
      expect(remove).toBeTruthy();
      const setRulesetCallsBeforeRemove = setRuleset.mock.calls.length;

      await act(async () => {
        remove?.click();
      });
      await settle();
      await settle();

      expect(applyThroughModule).toHaveBeenCalledTimes(1);
      const [, change] = applyThroughModule.mock.calls[0] ?? [];
      expect(change).toMatchObject({
        kind: "asset",
        operation: "remove",
        targetId: "asset:hearth/path/ritualist",
      });
      expect(setRuleset.mock.calls.length).toBeGreaterThan(
        setRulesetCallsBeforeRemove
      );
      expect(setRuleset).toHaveBeenLastCalledWith("own-1");
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
      expect(
        Array.from(view.querySelectorAll("h3")).some(
          (heading) => heading.textContent === "Retired"
        )
      ).toBe(false);
      expect(button("Restore")).toBeUndefined();
    });

    it("shows why a restore was refused, under Retired, and keeps the asset retired (#772)", async () => {
      restoreThroughModule.mockResolvedValue({
        refused: "That asset is not retired.",
      });
      const view = await renderWithAsset(true);

      await act(async () => {
        button("Restore")?.click();
      });
      await settle();
      await settle();

      expect(restoreThroughModule).toHaveBeenCalledTimes(1);
      expect(view.textContent).toContain("That asset is not retired.");
      expect(button("Restore")).toBeTruthy();
      expect(
        Array.from(view.querySelectorAll("h3")).some(
          (heading) => heading.textContent === "Retired"
        )
      ).toBe(true);
    });
  });
});
