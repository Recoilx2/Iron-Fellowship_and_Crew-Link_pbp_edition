import { describe, expect, it } from "vitest";
import { Datasworn } from "@datasworn-community/core";
import { resolveRules } from "../resolveRules";

function oracleCollection(packageId: string) {
  return {
    _id: `oracle_collection:${packageId}/core`,
    type: "oracle_collection",
    name: `${packageId} oracles`,
    oracle_type: "tables",
    contents: {
      action: {
        _id: `oracle_rollable:${packageId}/core/action`,
        type: "oracle_rollable",
        name: `${packageId} action`,
        oracle_type: "table_text",
        rows: [],
      },
    },
  };
}

function moveCategory(packageId: string) {
  return {
    _id: `move_category:${packageId}/adventure`,
    type: "move_category",
    name: `${packageId} moves`,
    contents: {
      face_danger: {
        _id: `move:${packageId}/adventure/face_danger`,
        type: "move",
        name: `${packageId} face danger`,
      },
    },
  };
}

function packageRules(packageId: string, stat: string, meter: string) {
  return {
    _id: packageId,
    oracles: { core: oracleCollection(packageId) },
    moves: { adventure: moveCategory(packageId) },
    assets: {},
    truths: {},
    rules: {
      stats: { [stat]: { label: stat } },
      condition_meters: { [meter]: { label: meter } },
      special_tracks: {},
      impacts: {},
    },
  };
}

function ruleset(id: string, stat: string, meter: string): Datasworn.Ruleset {
  return {
    ...packageRules(id, stat, meter),
    type: "ruleset",
  } as unknown as Datasworn.Ruleset;
}

function expansion(
  id: string,
  stat: string,
  meter: string,
): Datasworn.Expansion {
  return {
    ...packageRules(id, stat, meter),
    type: "expansion",
  } as unknown as Datasworn.Expansion;
}

describe("resolveRules", () => {
  it("builds the rules state from the base ruleset, expansions and homebrew", () => {
    const resolved = resolveRules({
      ruleset: ruleset("classic", "edge", "health"),
      expansions: [
        {
          package: expansion("delve", "shadow", "spirit"),
          isHomebrew: false,
        },
        {
          package: expansion("my_homebrew", "heart", "supply"),
          isHomebrew: true,
        },
      ],
      homebrew: {},
      settings: { progressTracks: ["Vow", "Combat"] },
    });

    expect(resolved.progressTracks).toEqual(["Vow", "Combat"]);

    expect(resolved.stats).toHaveProperty("edge");
    expect(resolved.stats).toHaveProperty("shadow");
    expect(resolved.stats).toHaveProperty("heart");
    expect(resolved.conditionMeters).toHaveProperty("health");
    expect(resolved.conditionMeters).toHaveProperty("spirit");
    expect(resolved.conditionMeters).toHaveProperty("supply");

    ["classic", "delve", "my_homebrew"].forEach((packageId) => {
      expect(
        resolved.moveMaps.moveMap[
          `move:${packageId}/adventure/face_danger`
        ],
      ).toBeDefined();
      expect(
        resolved.oracleMaps.oracleRollableMap[
          `oracle_rollable:${packageId}/core/action`
        ],
      ).toBeDefined();
      expect(resolved.tree[packageId]).toBeDefined();
    });

    expect(resolved.rootMoveCollectionIds).toContain(
      "move_category:my_homebrew/adventure",
    );
  });

  it("resolves two different base rulesets without resetting module state", () => {
    const classic = resolveRules({
      ruleset: ruleset("classic", "edge", "health"),
      expansions: [],
      homebrew: {},
      settings: {},
    });
    const starforged = resolveRules({
      ruleset: ruleset("starforged", "grit", "integrity"),
      expansions: [],
      homebrew: {},
      settings: {},
    });

    expect(classic.stats).toHaveProperty("edge");
    expect(classic.stats).not.toHaveProperty("grit");
    expect(starforged.stats).toHaveProperty("grit");
    expect(starforged.stats).not.toHaveProperty("edge");

    expect(classic.conditionMeters).toHaveProperty("health");
    expect(starforged.conditionMeters).toHaveProperty("integrity");

    // With no stored values, each ruleset's shipped progress tracks apply.
    expect(classic.progressTracks).toEqual(["Combat", "Vow", "Journey"]);
    expect(starforged.progressTracks).toContain("Scene Challenge");
  });
});
