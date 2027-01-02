import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
  RULESET_SETTINGS,
  registerCurrentRulesetReader,
  settingFor,
  type RulesetSettingsSource,
} from "../rulesetSettings";
import { getMomentumTrackFromSettings } from "data/defaultTracks";
import {
  burnMomentumResult,
  isMomentumBurnUseful,
} from "functions/momentumBurn";
import { askTheOracleIdsFor } from "hooks/useSystemOracle";
import { scoreStatRoll } from "stores/appState/rollers/scoreStatRoll";
import { ROLL_RESULT, ROLL_TYPE, type StatRoll } from "types/DieRolls.type";
import { AskTheOracle } from "../system.config";

function loaded(
  settings: Record<string, unknown> = {},
  packageId = "classic",
): RulesetSettingsSource {
  return {
    id: packageId,
    package: { _id: packageId, title: packageId },
    settings,
  };
}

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

afterEach(() => {
  registerCurrentRulesetReader(() => undefined);
});

// Seam under test: `settingFor(loadedRuleset, name)` (#286). A loaded
// ruleset is what the catalogue's `load` returns: its package content and
// its raw `settings` values, which for a config-file ruleset are the
// package's `x-mechanics` object.
describe("ruleset settings", () => {
  it("returns every registered setting's default for a ruleset with no values", () => {
    const ruleset = loaded();

    // Pin the registry's names: a new setting must be added here (and to
    // the literal-defaults test below) before the loop can pass for it.
    expect(RULESET_SETTINGS.map((setting) => setting.name)).toEqual([
      "actionTotalCap",
      "momentumBurn",
      "progressTracks",
      "oracleThresholds",
      "journeyPrompt",
      "retiredAssets",
      "advancement",
    ]);
    for (const setting of RULESET_SETTINGS) {
      const expected =
        typeof setting.default === "function"
          ? setting.default(ruleset)
          : setting.default;
      expect(settingFor(ruleset, setting.name), setting.name).toEqual(
        expected,
      );
    }
  });

  it("keeps the shipped games' mechanics as the defaults", () => {
    expect(settingFor(loaded(), "actionTotalCap")).toBe(10);
    expect(settingFor(loaded(), "momentumBurn")).toEqual({
      enabled: true,
      min: -6,
      max: 10,
      startingValue: 2,
      liftOnTie: false,
      negativeMomentumCancels: true,
    });
    expect(settingFor(loaded(), "progressTracks")).toEqual([
      "Combat",
      "Vow",
      "Journey",
    ]);
    expect(settingFor(loaded({}, "starforged"), "progressTracks")).toEqual([
      "Combat",
      "Vow",
      "Expedition",
      "Connection",
      "Scene Challenge",
    ]);
    expect(settingFor(loaded(), "oracleThresholds")).toEqual({});
    // The journey prompt is off until a ruleset sets it (#341).
    expect(settingFor(loaded(), "journeyPrompt")).toBeNull();
  });

  it("reads the retired assets (#740): none by default, the stored ids when sound", () => {
    expect(settingFor(loaded(), "retiredAssets")).toEqual([]);
    expect(
      settingFor(
        loaded({ retiredAssets: ["asset:invented/companion/hawk"] }),
        "retiredAssets",
      ),
    ).toEqual(["asset:invented/companion/hawk"]);
    // A malformed stored list retires nothing.
    for (const retiredAssets of ["hawk", [3], [""], { hawk: true }]) {
      expect(
        settingFor(loaded({ retiredAssets }), "retiredAssets"),
        JSON.stringify(retiredAssets),
      ).toEqual([]);
    }
    // A caller cannot change the default by mutating what it reads.
    settingFor(loaded(), "retiredAssets").push("asset:invented/path/scout");
    expect(settingFor(loaded(), "retiredAssets")).toEqual([]);
  });

  it("reads the advancement paths (#1389): none by default, the stored paths when sound", () => {
    const scout = "asset:invented/path/scout";
    const ranger = "asset:invented/path/ranger";
    expect(settingFor(loaded(), "advancement")).toEqual([]);
    expect(
      settingFor(
        loaded({
          advancement: [{ asset: ranger, from: [scout], count: 1, xp: 3 }],
        }),
        "advancement",
      ),
    ).toEqual([{ asset: ranger, from: [scout], count: 1, xp: 3 }]);
    // A malformed stored value reads as none.
    for (const advancement of ["ranger", 3, { asset: ranger }, null]) {
      expect(
        settingFor(loaded({ advancement }), "advancement"),
        JSON.stringify(advancement),
      ).toEqual([]);
    }
    // A caller cannot change the default by mutating what it reads.
    settingFor(loaded(), "advancement").push({
      asset: ranger,
      from: [scout],
      xp: 1,
    });
    expect(settingFor(loaded(), "advancement")).toEqual([]);
  });

  it("computes a default from the loaded ruleset's content", () => {
    // The catalogue id is a copy's own id; the shipped tracks follow the
    // package content the copy was made from.
    const starforgedCopy: RulesetSettingsSource = {
      id: "a-copy-of-starforged",
      package: { _id: "starforged", title: "Starforged" },
      settings: {},
    };

    expect(settingFor(starforgedCopy, "progressTracks")).toContain(
      "Scene Challenge",
    );
    // An unknown package keeps the Ironsworn fallback, as before.
    expect(settingFor(loaded({}, "frontier"), "progressTracks")).toEqual([
      "Combat",
      "Vow",
      "Journey",
    ]);
  });

  it("lets a ruleset's settings win over the default", () => {
    const ruleset = loaded({
      actionTotalCap: 12,
      momentumBurn: { liftOnTie: true },
      progressTracks: ["Oath", "Trail"],
      journeyPrompt: {
        hexes: 3,
        moveId: "move:classic/adventure/reach_your_destination",
      },
    });

    expect(settingFor(ruleset, "actionTotalCap")).toBe(12);
    // A partial momentum-burn value keeps the other Ironsworn defaults.
    expect(settingFor(ruleset, "momentumBurn")).toEqual({
      enabled: true,
      min: -6,
      max: 10,
      startingValue: 2,
      liftOnTie: true,
      negativeMomentumCancels: true,
    });
    expect(settingFor(ruleset, "progressTracks")).toEqual(["Oath", "Trail"]);
    expect(settingFor(ruleset, "journeyPrompt")).toEqual({
      hexes: 3,
      moveId: "move:classic/adventure/reach_your_destination",
    });
  });

  it("falls back to the default for a malformed stored value", () => {
    const ruleset = loaded({
      actionTotalCap: 0,
      progressTracks: [],
      momentumBurn: { min: "deep" },
    });

    expect(settingFor(ruleset, "actionTotalCap")).toBe(10);
    expect(settingFor(ruleset, "progressTracks")).toEqual([
      "Combat",
      "Vow",
      "Journey",
    ]);
    expect(settingFor(ruleset, "momentumBurn").min).toBe(-6);

    // A burn whose range would invert, and an oracle threshold naming an
    // unknown odd or an empty id, each fall back whole.
    expect(
      settingFor(loaded({ momentumBurn: { min: 10, max: 10 } }), "momentumBurn"),
    ).toEqual(settingFor(loaded(), "momentumBurn"));
    expect(
      settingFor(
        loaded({ oracleThresholds: { not_an_odd: "move:frontier/fate" } }),
        "oracleThresholds",
      ),
    ).toEqual({});
    expect(
      settingFor(
        loaded({ oracleThresholds: { [AskTheOracle.Likely]: "" } }),
        "oracleThresholds",
      ),
    ).toEqual({});

    // A journey prompt without a positive hex count and a move id is
    // off, not half-on.
    for (const journeyPrompt of [
      { hexes: 0, moveId: "move:frontier/fate" },
      { hexes: 3, moveId: "" },
      { hexes: 3 },
      { moveId: "move:frontier/fate" },
      "every 3 hexes",
    ]) {
      expect(
        settingFor(loaded({ journeyPrompt }), "journeyPrompt"),
        JSON.stringify(journeyPrompt),
      ).toBeNull();
    }
  });

  it("lets a config file's x-mechanics win over the default", () => {
    const fixture = JSON.parse(
      readFileSync(
        new URL(
          "../../../supabase/site/config/rulesets/frontier.json",
          import.meta.url,
        ),
        "utf8",
      ),
    ) as { _id: string; title: string; "x-mechanics": Record<string, unknown> };
    // The shape the catalogue loader hands on for a mounted ruleset.
    const ruleset: RulesetSettingsSource = {
      id: fixture._id,
      package: fixture,
      settings: fixture["x-mechanics"],
    };

    expect(settingFor(ruleset, "progressTracks")).toEqual([
      "Oath",
      "Trail",
      "Peril",
    ]);
    expect(settingFor(ruleset, "actionTotalCap")).toBe(12);
    expect(settingFor(ruleset, "momentumBurn")).toEqual({
      enabled: true,
      min: -4,
      max: 8,
      startingValue: 1,
      liftOnTie: true,
      negativeMomentumCancels: false,
    });
    expect(
      settingFor(ruleset, "oracleThresholds")[AskTheOracle.Likely],
    ).toBe("move:frontier/fate/ask_the_oracle.likely");
    // The mounted ruleset sets the journey prompt (#346's browser
    // test drives it through this setting, never a test-only path):
    // every 2 hexes, prompt the party to roll its oath move.
    expect(settingFor(ruleset, "journeyPrompt")).toEqual({
      hexes: 2,
      moveId: "move:frontier/frontier_moves/swear_an_oath",
    });
  });

  it("drives the stat roll and momentum burn from the ruleset's settings", () => {
    const ruleset = loaded({
      actionTotalCap: 12,
      momentumBurn: { negativeMomentumCancels: false, liftOnTie: true },
    });

    expect(
      scoreStatRoll(
        { action: 12, modifier: 1, challenge1: 9, challenge2: 9 },
        ruleset,
      ).total,
    ).toBe(12);
    expect(
      scoreStatRoll(
        { action: 4, momentum: -4, challenge1: 1, challenge2: 1 },
        ruleset,
      ).matchedNegativeMomentum,
    ).toBe(false);
    // Momentum 6 ties a challenge die and lifts because liftOnTie is on.
    expect(isMomentumBurnUseful(miss, 6, ruleset)).toBe(true);
    expect(burnMomentumResult(miss, 8, ruleset)).toBe(ROLL_RESULT.HIT);

    const noBurn = loaded({ momentumBurn: { enabled: false } });
    expect(isMomentumBurnUseful(miss, 10, noBurn)).toBe(false);
  });

  it("drives the momentum track and oracle ids from the ruleset's settings", () => {
    const ruleset = loaded({
      momentumBurn: { min: -4, max: 8, startingValue: 1 },
      oracleThresholds: {
        [AskTheOracle.Likely]: "move:frontier/fate/ask_the_oracle.likely",
      },
    });

    expect(getMomentumTrackFromSettings(ruleset)).toEqual({
      min: -4,
      max: 8,
      startingValue: 1,
    });
    expect(askTheOracleIdsFor(ruleset)[AskTheOracle.Likely]).toBe(
      "move:frontier/fate/ask_the_oracle.likely",
    );
  });

  it("reads the current ruleset when a reader has no ruleset passed", () => {
    const ruleset = loaded({
      actionTotalCap: 12,
      momentumBurn: { min: -4, max: 8, startingValue: 1 },
    });
    registerCurrentRulesetReader(() => ruleset);

    expect(
      scoreStatRoll({ action: 12, modifier: 1, challenge1: 9, challenge2: 9 })
        .total,
    ).toBe(12);
    expect(isMomentumBurnUseful(miss, 7)).toBe(true);
    // The track differs from the default (-6/10/2), so this only passes
    // when the current-ruleset reader is actually consulted.
    expect(getMomentumTrackFromSettings()).toEqual({
      min: -4,
      max: 8,
      startingValue: 1,
    });
  });
});
