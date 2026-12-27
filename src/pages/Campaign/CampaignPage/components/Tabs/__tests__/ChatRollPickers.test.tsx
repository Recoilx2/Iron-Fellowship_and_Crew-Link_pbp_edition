/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { ThemeProvider, createTheme } from "@mui/material";
import type { Datasworn } from "@datasworn-community/core";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Seam under test: the chat oracle picker's empty state (#681). While the
// rules load it says "Loading oracles…"; once they are loaded and the
// campaign's content filter hides every table, it says so instead of
// loading forever.

const hiddenTable = {
  _id: "oracle_rollable:test/hidden",
  name: "Hidden Table",
  type: "oracle_rollable",
  oracle_type: "table_text",
  dice: "1d6",
  rows: [
    {
      _id: "oracle_rollable.row:test/hidden.1",
      roll: { min: 1, max: 6 },
      text: "Hidden result",
    },
  ],
} as unknown as Datasworn.OracleRollable;

const rootCollection = {
  _id: "oracle_collection:test/root",
  name: "Test Oracles",
  type: "oracle_collection",
  oracle_type: "tables",
  contents: {
    [hiddenTable._id]: hiddenTable,
  },
  collections: {},
} as unknown as Datasworn.OracleTablesCollection;

const state = {
  rules: {
    loadedRulesetId: "",
    rulesetLoadError: undefined as string | undefined,
    expansionPackages: [] as Datasworn.Expansion[],
    rootOracleCollectionIds: [] as string[],
    oracleMaps: {
      oracleCollectionMap: {} as Record<string, Datasworn.OracleCollection>,
      oracleRollableMap: {} as Record<string, Datasworn.OracleRollable>,
    },
    baseRuleset: undefined as Datasworn.Ruleset | undefined,
  },
  campaigns: {
    currentCampaign: {
      currentCampaign: {
        contentFilter: undefined as
          | { lines?: string[]; presetId?: string }
          | undefined,
        rulesetId: "test-ruleset",
      },
    },
  },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));

vi.mock("hooks/useSystemOracle", () => ({
  useSystemOracles: () => ({ askTheOracle: {} }),
}));

import { ChatRollPicker } from "../ChatRollPickers";

const grey = { light: "#666", main: "#444", dark: "#222", contrastText: "#fff" };
const theme = createTheme({
  palette: { darkGrey: grey },
  fontFamilyTitle: "serif",
});

describe("ChatRollPicker oracle empty state (#681)", () => {
  let root: Root | undefined;
  let container: HTMLDivElement | undefined;

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    root = undefined;
    container = undefined;
    state.rules.loadedRulesetId = "";
    state.rules.rulesetLoadError = undefined;
    state.rules.expansionPackages = [];
    state.rules.rootOracleCollectionIds = [];
    state.rules.oracleMaps.oracleCollectionMap = {};
    state.rules.oracleMaps.oracleRollableMap = {};
    state.campaigns.currentCampaign.currentCampaign.contentFilter = undefined;
    vi.clearAllMocks();
  });

  function render(): void {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => {
      root?.render(
        <ThemeProvider theme={theme}>
          <ChatRollPicker
            kind="oracle"
            stats={{}}
            conditionMeters={{}}
            characterName={null}
            context={{ characterId: null, uid: "player-1", gmsOnly: false }}
            roller={{
              rollGroups: async () => [],
              rollExpression: async () => undefined,
            }}
            onClose={() => {}}
            onRoll={() => {}}
          />
        </ThemeProvider>
      );
    });
  }

  it("shows Loading oracles while the rules load", () => {
    state.rules.loadedRulesetId = "";
    state.rules.rootOracleCollectionIds = [];
    render();
    expect(document.body.textContent).toContain("Loading oracles…");
    expect(document.body.textContent).not.toContain("content filter");
  });

  it("shows a load failure instead of loading forever when the ruleset load failed", () => {
    state.rules.loadedRulesetId = "";
    state.rules.rulesetLoadError = "Ruleset file is missing on the server";
    render();
    expect(document.body.textContent).toContain(
      "Could not load the ruleset's oracles."
    );
    expect(document.body.textContent).not.toContain("Loading oracles…");
  });

  it("says no oracle table is shown when the filter hides every table", () => {
    // Rules are loaded: a root collection with one table exists.
    state.rules.loadedRulesetId = "test-ruleset";
    state.rules.rootOracleCollectionIds = [rootCollection._id];
    state.rules.oracleMaps.oracleCollectionMap = {
      [rootCollection._id]: rootCollection,
    };
    state.rules.oracleMaps.oracleRollableMap = {
      [hiddenTable._id]: hiddenTable,
    };
    // The campaign's filter hides every oracle table.
    state.campaigns.currentCampaign.currentCampaign.contentFilter = {
      lines: ["!oracle_rollable:**"],
    };
    render();
    expect(document.body.textContent).toContain(
      "No oracle table is shown under this campaign's content filter."
    );
    expect(document.body.textContent).not.toContain("Loading oracles…");
  });
});
