import { beforeEach, describe, expect, it, vi } from "vitest";
import { useStore } from "stores/store";
import { getActiveMomentumTrack } from "data/defaultTracks";
import { scoreStatRoll } from "stores/appState/rollers/scoreStatRoll";
import {
  burnMomentumResult,
  isMomentumBurnUseful,
} from "functions/momentumBurn";
import { askTheOracleIdsFor } from "hooks/useSystemOracle";
import { AskTheOracle } from "config/system.config";
import { ROLL_RESULT, ROLL_TYPE, type StatRoll } from "types/DieRolls.type";

const catalogueMock = vi.hoisted(() => ({ load: vi.fn() }));

vi.mock("data/rulesetCatalogue", () => catalogueMock);
vi.mock("hooks/useGameSystem", () => ({ getSystem: () => "ironsworn" }));

const frontier = {
  _id: "frontier",
  title: "Frontier",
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

const miss: StatRoll = {
  type: ROLL_TYPE.STAT,
  action: 3,
  challenge1: 6,
  challenge2: 8,
  modifier: 0,
  result: ROLL_RESULT.MISS,
  rollLabel: "test",
  timestamp: new Date(),
  characterId: null,
  uid: "uid",
  gmsOnly: false,
};

// Seam under test: the production store wiring in `stores/store.ts`. The
// readers below are called with no ruleset argument, as the rollers, the
// burn helper and the momentum track call them in the app, so they only
// see frontier's values if the store registered a reader carrying the
// loaded ruleset's settings.
describe("rules store settings wiring", () => {
  beforeEach(() => {
    catalogueMock.load.mockReset();
    catalogueMock.load.mockImplementation(async (id: string) => ({
      id,
      name: id,
      package: frontier,
      settings: {
        progressTracks: ["Oath", "Trail", "Peril"],
        actionTotalCap: 12,
        momentumBurn: { min: -4, max: 8, startingValue: 1, liftOnTie: true },
        oracleThresholds: {
          [AskTheOracle.Likely]: "move:frontier/fate/ask_the_oracle.likely",
        },
      },
    }));
  });

  it("carries a loaded ruleset's settings to the no-argument readers", async () => {
    await useStore.getState().rules.setRuleset("frontier");

    expect(useStore.getState().rules.rulesetSettings).toMatchObject({
      actionTotalCap: 12,
      momentumBurn: { min: -4, max: 8, startingValue: 1 },
    });
    expect(getActiveMomentumTrack()).toEqual({
      min: -4,
      max: 8,
      startingValue: 1,
    });
    expect(
      scoreStatRoll({ action: 12, modifier: 1, challenge1: 9, challenge2: 9 })
        .total,
    ).toBe(12);
    // Frontier lifts on a tie: momentum 6 ties the first challenge die.
    expect(isMomentumBurnUseful(miss, 6)).toBe(true);
    expect(burnMomentumResult(miss, 8)).toBe(ROLL_RESULT.HIT);
    expect(askTheOracleIdsFor()[AskTheOracle.Likely]).toBe(
      "move:frontier/fate/ask_the_oracle.likely",
    );
  });
});
