import { beforeEach, describe, expect, it, vi } from "vitest";
import type { WorldRandomTableRow } from "api-calls/world/worldRandomTables";
import { createCurrentWorldSlice } from "../currentWorld.slice";
import { createRulesSlice } from "stores/rules/rules.slice";
import { lookupRollableOracle } from "stores/appState/rollers/resolveOracleRoll";

const listener = vi.hoisted(() => ({
  onChange: undefined as
    | ((tables: WorldRandomTableRow[]) => void)
    | undefined,
  unsubscribe: vi.fn(),
}));

vi.mock("api-calls/world/worldRandomTables", () => ({
  listenToWorldRandomTables: vi.fn(
    (
      _worldId: string,
      onChange: (tables: WorldRandomTableRow[]) => void,
    ) => {
      listener.onChange = onChange;
      return listener.unsubscribe;
    },
  ),
}));

const rulesetsMock = vi.hoisted(() => ({
  defaultExpansions: {} as Record<string, unknown>,
  thirdPartyExpansions: {} as Record<string, unknown>,
  loadIncludedExpansion: vi.fn(),
}));

vi.mock("data/rulesets", () => rulesetsMock);

const baseRuleset = {
  _id: "classic",
  oracles: {},
  moves: {},
  assets: {},
  truths: {},
  rules: {
    stats: { edge: { label: "Edge" } },
    condition_meters: {},
    special_tracks: {},
    impacts: {},
  },
};

type TestState = {
  worlds: {
    worldMap: Record<string, unknown>;
    currentWorld: ReturnType<typeof createCurrentWorldSlice>;
  };
  homebrew: { collections: Record<string, unknown>; expansions: Record<string, unknown> };
  rules: ReturnType<typeof createRulesSlice>;
  auth: { uid: string };
};

function table(id: string, name: string): WorldRandomTableRow {
  return {
    id,
    world_id: "world-1",
    name,
    shared_with_players: true,
    die_size: 6,
    rows: [
      { low: 1, high: 3, result: "Calm" },
      { low: 4, high: 6, result: "Storm" },
    ],
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
  };
}

function createTestState() {
  const state = {
    worlds: {
      worldMap: {
        "world-1": { name: "Ember Coast", settingKey: "classic", ownerIds: [] },
        "world-2": { name: "Ashen Vale", settingKey: "classic", ownerIds: [] },
      },
      currentWorld: undefined,
    },
    homebrew: { collections: {}, expansions: {} },
    rules: undefined,
    auth: { uid: "gm-1" },
  } as unknown as TestState;
  const set = (updater: (store: TestState) => void) => {
    updater(state);
  };
  state.rules = createRulesSlice(
    set as never,
    (() => state) as never,
    undefined as never,
  );
  state.worlds.currentWorld = createCurrentWorldSlice(
    set as never,
    (() => state) as never,
    undefined as never,
  );
  return state;
}

describe("current-world random tables (#369)", () => {
  beforeEach(() => {
    listener.onChange = undefined;
    listener.unsubscribe.mockClear();
    rulesetsMock.defaultExpansions = {};
    rulesetsMock.thirdPartyExpansions = {};
  });

  it("fills its tables from the listener, rolls them as oracles under the world's name, and clears them when the world changes", () => {
    const state = createTestState();
    state.rules.baseRuleset = baseRuleset as never;
    state.rules.activeRulesetId = "classic";
    state.rules.expansionIds = [];
    state.rules.rebuildRules();

    const currentWorld = state.worlds.currentWorld;
    currentWorld.setCurrentWorldId("world-1");
    const unsubscribe = currentWorld.currentWorldRandomTables.subscribe(
      "world-1",
    );
    expect(listener.onChange).toBeDefined();

    listener.onChange!([table("table-1", "Weather")]);

    expect(
      Object.keys(currentWorld.currentWorldRandomTables.randomTableMap),
    ).toEqual(["table-1"]);
    // The GM's rules gain the world's tables as one oracle group.
    expect(state.rules.rootOracleCollectionIds).toContain(
      "oracle_collection:world-1/world-random-tables",
    );
    const collection =
      state.rules.oracleMaps.oracleCollectionMap[
        "oracle_collection:world-1/world-random-tables"
      ];
    expect(collection.name).toBe("Ember Coast");
    const oracle =
      state.rules.oracleMaps.oracleRollableMap[
        "oracle_rollable:world-1/world-random-tables/table-1"
      ];
    expect(oracle.name).toBe("Weather");
    expect(oracle.dice).toBe("1d6");
    // The roll path resolves the oracle through the Datasworn tree.
    expect(
      lookupRollableOracle(
        "oracle_rollable:world-1/world-random-tables/table-1",
      )?.name,
    ).toBe("Weather");

    // A table added while the campaign is open appears without a reload.
    listener.onChange!([table("table-1", "Weather"), table("table-2", "Harbor")]);
    expect(
      Object.keys(currentWorld.currentWorldRandomTables.randomTableMap).sort(),
    ).toEqual(["table-1", "table-2"]);
    expect(
      state.rules.oracleMaps.oracleRollableMap[
        "oracle_rollable:world-1/world-random-tables/table-2"
      ]?.name,
    ).toBe("Harbor");

    // Changing the world clears the tables and their oracle group.
    currentWorld.setCurrentWorldId("world-2");
    expect(
      state.worlds.currentWorld.currentWorldRandomTables.randomTableMap,
    ).toEqual({});
    expect(state.rules.rootOracleCollectionIds).not.toContain(
      "oracle_collection:world-1/world-random-tables",
    );

    unsubscribe();
    expect(listener.unsubscribe).toHaveBeenCalled();
  });
});
