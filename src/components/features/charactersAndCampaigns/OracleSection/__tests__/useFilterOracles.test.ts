/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, createElement } from "react";
import { createRoot, Root } from "react-dom/client";
import type { Datasworn } from "@datasworn-community/core";
import { ReferenceModeContext } from "hooks/useReferenceMode";

(
  globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

// Seam under test: the sheet's oracle list hook (#392, #648). The store
// container is replaced, not the code under test: the real selectors,
// useCampaignContentFilter and selectFilteredOracleMaps run against
// this state. These cases pin the two branches the list has: the
// campaign's content filter hides tables, and reference mode — a
// ruleset browsed to read, no campaign's picker — keeps the unfiltered
// maps.

const hiddenTable = {
  _id: "oracle_rollable:test/hidden",
  name: "Hidden Table",
  type: "oracle_rollable",
  oracle_type: "table_text",
  dice: "1d6",
  tags: { _core: { supernatural: true } },
  rows: [
    {
      _id: "oracle_rollable.row:test/hidden.1",
      roll: { min: 1, max: 6 },
      text: "Hidden result",
    },
  ],
} as unknown as Datasworn.OracleRollable;

const shownTable = {
  _id: "oracle_rollable:test/shown",
  name: "Shown Table",
  type: "oracle_rollable",
  oracle_type: "table_text",
  dice: "1d6",
  rows: [
    {
      _id: "oracle_rollable.row:test/shown.1",
      roll: { min: 1, max: 6 },
      text: "Shown result",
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
    [shownTable._id]: shownTable,
  },
  collections: {},
} as unknown as Datasworn.OracleTablesCollection;

interface TestCampaign {
  rulesetId?: string;
  contentFilter?: { presetId?: string; lines?: string[] };
  hiddenOracleIds?: string[];
}

const state = {
  rules: {
    loadedRulesetId: "starforged",
    baseRuleset: undefined as unknown,
    expansionPackages: [] as unknown[],
    rootOracleCollectionIds: [rootCollection._id],
    oracleMaps: {
      oracleCollectionMap: {
        [rootCollection._id]: rootCollection,
      } as Record<string, Datasworn.OracleCollection>,
      oracleRollableMap: {
        [hiddenTable._id]: hiddenTable,
        [shownTable._id]: shownTable,
      } as Record<string, Datasworn.OracleRollable>,
    },
  },
  campaigns: {
    currentCampaign: {
      currentCampaignId: "campaign-1" as string | null,
      currentCampaign: {
        rulesetId: "starforged",
        hiddenOracleIds: [],
      } as TestCampaign | null,
    },
    campaignMap: {} as Record<string, TestCampaign>,
  },
  settings: { pinnedOraclesIds: {} as Record<string, boolean> },
  appState: { announce: vi.fn() },
};

vi.mock("stores/store", () => ({
  useStore: (selector: (store: typeof state) => unknown) => selector(state),
}));

import { useFilterOracles } from "../useFilterOracles";

type Filtered = ReturnType<typeof useFilterOracles>;

let filtered: Filtered | undefined;

function Probe() {
  filtered = useFilterOracles();
  return null;
}

function currentFiltered(): Filtered {
  if (!filtered) {
    throw new Error("the probe did not render");
  }
  return filtered;
}

function renderProbe(referenceMode: boolean): {
  root: Root;
  container: HTMLDivElement;
} {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      createElement(
        ReferenceModeContext.Provider,
        { value: referenceMode },
        createElement(Probe),
      ),
    );
  });
  return { root, container };
}

function unmountProbe(root: Root, container: HTMLDivElement) {
  act(() => root.unmount());
  container.remove();
  filtered = undefined;
}

const HIDING_FILTER = {
  lines: ["!oracle_rollable:** [_core.supernatural=true]"],
};

describe("useFilterOracles content filter branches", () => {
  beforeEach(() => {
    state.campaigns.currentCampaign.currentCampaign = {
      rulesetId: "starforged",
      hiddenOracleIds: [],
    };
    state.rules.loadedRulesetId = "starforged";
    state.rules.baseRuleset = undefined;
    state.rules.expansionPackages = [];
  });

  afterEach(() => {
    filtered = undefined;
  });

  it("hides the tables the campaign's content filter hides", () => {
    state.campaigns.currentCampaign.currentCampaign = {
      rulesetId: "starforged",
      contentFilter: HIDING_FILTER,
      hiddenOracleIds: [],
    };

    const { root, container } = renderProbe(false);
    try {
      const result = currentFiltered();
      expect(result.oracles[hiddenTable._id]).toBeUndefined();
      expect(result.oracles[shownTable._id]).toBe(shownTable);
      const collection = result.oracleCollections[
        rootCollection._id
      ] as Datasworn.OracleTablesCollection;
      expect(collection.contents?.[hiddenTable._id]).toBeUndefined();
      expect(collection.contents?.[shownTable._id]).toBe(shownTable);
    } finally {
      unmountProbe(root, container);
    }
  });

  it("keeps the unfiltered maps in reference mode, filter or no filter", () => {
    // Reference mode browses a ruleset to read; it is no campaign's
    // picker, so the same hiding filter changes nothing there.
    state.campaigns.currentCampaign.currentCampaign = {
      rulesetId: "starforged",
      contentFilter: HIDING_FILTER,
      hiddenOracleIds: [],
    };

    const { root, container } = renderProbe(true);
    try {
      const result = currentFiltered();
      expect(result.oracles).toBe(state.rules.oracleMaps.oracleRollableMap);
      expect(result.oracles[hiddenTable._id]).toBe(hiddenTable);
    } finally {
      unmountProbe(root, container);
    }
  });

  it("keeps the unfiltered maps outside reference mode with no filter", () => {
    // Control: without a filter the same maps pass through untouched,
    // so the hiding above comes from the filter, not the wiring.
    const { root, container } = renderProbe(false);
    try {
      const result = currentFiltered();
      expect(result.oracles).toBe(state.rules.oracleMaps.oracleRollableMap);
      expect(result.oracles[hiddenTable._id]).toBe(hiddenTable);
    } finally {
      unmountProbe(root, container);
    }
  });
});
