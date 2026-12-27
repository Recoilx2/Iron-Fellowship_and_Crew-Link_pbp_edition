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
vi.mock("data/rulesetCatalogue", () => catalogue);
vi.mock("api-calls/rulesets/getRulesetRow", () => ({ getRulesetRow }));
vi.mock("api-calls/rulesets/copyRuleset", () => ({ copyRuleset }));
vi.mock("api-calls/rulesets/getRulesetUsage", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("api-calls/rulesets/getRulesetUsage")
  >()),
  getRulesetUsage,
}));
vi.mock("file-saver", () => ({ saveAs }));
vi.mock("providers/HeadProvider/Head", () => ({ Head: () => null }));
vi.mock("components/shared/MarkdownRenderer", () => ({
  MarkdownRenderer: (props: { markdown: string }) => <p>{props.markdown}</p>,
}));
vi.mock("components/features/assets/AssetCard", () => ({
  AssetCard: (props: { assetId: string }) => <div>{`card ${props.assetId}`}</div>,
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
  palette: { darkGrey: { light: "#666", main: "#444", dark: "#222", contrastText: "#fff" } },
  fontFamilyTitle: "serif",
});

function freshState(): TestState {
  return {
    auth: { uid: "me" },
    // The dialog's live region reads the announcement.
    appState: { screenReaderAnnouncement: undefined, screenReaderAnnouncementId: 0 },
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
      moveMaps: { moveMap: { "classic/moves/a/one": {}, "classic/moves/a/two": {} } },
      oracleMaps: { oracleRollableMap: { "classic/oracles/x/y": {} } },
      assetMaps: {
        assetCollectionMap: {
          "classic/collections/assets/path": {
            _id: "classic/collections/assets/path",
            name: "Path",
            contents: { "classic/assets/path/ritualist": { _id: "classic/assets/path/ritualist" } },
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
    const dialogCopy = Array.from(document.body.querySelectorAll("button")).filter(
      (candidate) => candidate.textContent === "Copy"
    ).pop() as HTMLElement;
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
});
