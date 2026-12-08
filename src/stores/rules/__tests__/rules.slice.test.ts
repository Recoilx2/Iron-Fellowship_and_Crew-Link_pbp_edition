import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { createRulesSlice } from "../rules.slice";
import { applyMechanics, resetMechanics } from "config/mechanics.config";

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

const delveExpansion = {
  _id: "delve",
  oracles: {},
  moves: {},
  assets: {},
  truths: {},
  rules: {
    stats: { shadow: { label: "Shadow" } },
    condition_meters: {},
    special_tracks: {},
    impacts: {},
  },
};

const replacementRuleset = {
  _id: "frontier",
  oracles: {},
  moves: {},
  assets: {},
  truths: {},
  rules: {
    stats: { grit: { label: "Grit" } },
    condition_meters: {},
    special_tracks: {},
    impacts: {},
  },
};

const rulesetsMock = vi.hoisted(() => ({
  defaultExpansions: {} as Record<string, unknown>,
  thirdPartyExpansions: {} as Record<string, unknown>,
  loadIncludedExpansion: vi.fn(),
}));

const catalogueMock = vi.hoisted(() => ({
  load: vi.fn(),
}));

vi.mock("hooks/useGameSystem", () => ({
  getSystem: () => "ironsworn",
}));

vi.mock("data/rulesets", () => rulesetsMock);
vi.mock("data/rulesetCatalogue", () => catalogueMock);

type TestState = {
  rules: ReturnType<typeof createRulesSlice>;
  homebrew: {
    collections: Record<string, unknown>;
    expansions: Record<string, typeof delveExpansion>;
  };
};

function createTestState(): TestState {
  const state = {
    homebrew: {
      collections: {},
      expansions: {},
    },
  } as TestState;

  const set = (updater: (store: TestState) => void) => {
    updater(state);
  };

  state.rules = createRulesSlice(
    set as never,
    (() => state) as never,
    undefined as never,
  );

  return state;
}

describe("createRulesSlice lazy loading", () => {
  beforeEach(() => {
    resetMechanics();
    delete rulesetsMock.defaultExpansions.delve;
    delete rulesetsMock.thirdPartyExpansions.delve;
    rulesetsMock.loadIncludedExpansion.mockClear();
    catalogueMock.load.mockReset();
    catalogueMock.load.mockImplementation(async (id: string) => ({
      id,
      name: id,
      package: id === "frontier" ? replacementRuleset : baseRuleset,
      settings: {},
    }));
    rulesetsMock.loadIncludedExpansion.mockImplementation(async (id: string) => {
      if (id !== "delve") {
        return undefined;
      }

      rulesetsMock.defaultExpansions.delve = delveExpansion;
      return delveExpansion;
    });
  });

  afterEach(() => {
    resetMechanics();
  });

  it("loads a ruleset by id through the catalogue and builds it", async () => {
    const state = createTestState();

    await state.rules.setRuleset("classic");

    expect(catalogueMock.load).toHaveBeenCalledWith("classic");
    expect(state.rules.activeRulesetId).toBe("classic");
    expect(state.rules.baseRuleset?._id).toBe("classic");
    expect(state.rules.stats).toHaveProperty("edge");
  });

  it("loads included expansions and rebuilds rules after they resolve", async () => {
    const state = createTestState();
    await state.rules.setRuleset("classic");
    state.rules.expansionIds = ["delve"];

    await state.rules.loadIncludedExpansions(["delve"]);

    expect(rulesetsMock.loadIncludedExpansion).toHaveBeenCalledWith("delve");
    expect(state.rules.stats).toHaveProperty("edge");
    expect(state.rules.stats).toHaveProperty("shadow");
  });

  it("applies a replacing ruleset and rebuilds its progress tracks", async () => {
    applyMechanics({ progressTracks: ["Oath", "Trail", "Peril"] });

    const state = createTestState();

    await state.rules.setRuleset("frontier");

    expect(state.rules.activeRulesetId).toBe("frontier");
    expect(state.rules.baseRuleset?._id).toBe("frontier");
    expect(state.rules.stats).toHaveProperty("grit");
    expect(state.rules.progressTracks).toEqual(["Oath", "Trail", "Peril"]);
  });

  it("triggers included expansion loading when expansion IDs change", async () => {
    const state = createTestState();
    await state.rules.setRuleset("classic");

    state.rules.setExpansionIds(["delve"]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(rulesetsMock.loadIncludedExpansion).toHaveBeenCalledWith("delve");
    expect(state.rules.stats).toHaveProperty("shadow");
  });
});
