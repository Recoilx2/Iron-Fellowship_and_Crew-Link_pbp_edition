import { beforeEach, describe, expect, it, vi } from "vitest";
import { Datasworn } from "@datasworn-community/core";
import { createRulesSlice } from "../rules.slice";

const loader = vi.hoisted(() => ({
  loadBuiltIn: vi.fn(),
  listMounted: vi.fn(async () => []),
  loadMounted: vi.fn(async () => undefined),
  listRulesetRows: vi.fn(async () => []),
  loadRulesetRow: vi.fn(async () => undefined),
  loadRulesetRowByDataswornId: vi.fn(async () => undefined),
}));

vi.mock("data/rulesetCatalogueLoader", () => ({
  createDefaultRulesetLoader: () => loader,
}));

vi.mock("hooks/useGameSystem", () => ({ getSystem: () => "ironsworn" }));

function ruleset(
  id: string,
  stat: string,
  moveId: string,
): Datasworn.Ruleset {
  return {
    _id: id,
    type: "ruleset",
    oracles: {},
    moves: {
      combat: {
        _id: `move_category:${id}/combat`,
        type: "move_category",
        name: "Combat",
        contents: {
          strike: { _id: moveId, type: "move", name: "Strike" },
        },
      },
    },
    assets: {},
    truths: {},
    rules: {
      stats: { [stat]: { label: stat } },
      condition_meters: {},
      special_tracks: {},
      impacts: {},
    },
  } as unknown as Datasworn.Ruleset;
}

const classic = ruleset("classic", "edge", "move:classic/combat/strike");
const starforged = ruleset(
  "starforged",
  "grit",
  "move:starforged/combat/strike",
);

type TestState = {
  rules: ReturnType<typeof createRulesSlice>;
  homebrew: {
    collections: Record<string, unknown>;
    expansions: Record<string, unknown>;
  };
};

function createTestState(): TestState {
  const state = {
    homebrew: { collections: {}, expansions: {} },
  } as TestState;

  state.rules = createRulesSlice(
    ((updater: (store: TestState) => void) => updater(state)) as never,
    (() => state) as never,
    undefined as never,
  );

  return state;
}

describe("rules store ruleset selection", () => {
  beforeEach(() => {
    loader.loadBuiltIn.mockReset();
    loader.loadBuiltIn.mockImplementation(async (id: string) => {
      if (id === "classic") return classic;
      if (id === "starforged") return starforged;
      return undefined;
    });
  });

  it("builds classic then starforged from their ids with no reset", async () => {
    const state = createTestState();

    await state.rules.setRuleset("classic");

    expect(state.rules.activeRulesetId).toBe("classic");
    expect(state.rules.stats).toHaveProperty("edge");
    expect(state.rules.moveMaps.moveMap).toHaveProperty(
      "move:classic/combat/strike",
    );

    await state.rules.setRuleset("starforged");

    expect(state.rules.activeRulesetId).toBe("starforged");
    expect(state.rules.stats).toHaveProperty("grit");
    expect(state.rules.stats).not.toHaveProperty("edge");
    expect(state.rules.moveMaps.moveMap).toHaveProperty(
      "move:starforged/combat/strike",
    );
    expect(state.rules.moveMaps.moveMap).not.toHaveProperty(
      "move:classic/combat/strike",
    );
  });

  it("never lets a slower earlier load overwrite a newer one", async () => {
    const state = createTestState();

    let resolveClassic: (ruleset: Datasworn.Ruleset) => void = () => {};
    loader.loadBuiltIn.mockImplementation(async (id: string) => {
      if (id === "classic") {
        return new Promise<Datasworn.Ruleset>((resolve) => {
          resolveClassic = resolve;
        });
      }
      if (id === "starforged") return starforged;
      return undefined;
    });

    const classicLoad = state.rules.setRuleset("classic");
    await state.rules.setRuleset("starforged");

    expect(state.rules.activeRulesetId).toBe("starforged");

    resolveClassic(classic);
    await classicLoad;

    expect(state.rules.activeRulesetId).toBe("starforged");
    expect(state.rules.stats).toHaveProperty("grit");
    expect(state.rules.stats).not.toHaveProperty("edge");
    expect(state.rules.moveMaps.moveMap).toHaveProperty(
      "move:starforged/combat/strike",
    );
    expect(state.rules.moveMaps.moveMap).not.toHaveProperty(
      "move:classic/combat/strike",
    );
  });
});
