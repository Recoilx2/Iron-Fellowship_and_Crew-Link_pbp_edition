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

  it("adds a world's oracle collections through the same path as expansion packages", () => {
    // A world's random tables roll as oracles (#369): their collections
    // join under a package keyed by the world id they were converted
    // with, through the same merge path as every other package — parsed
    // into the maps, merged over what resolved so far, roots appended.
    const worldTable = {
      _id: "oracle_rollable:world-1/tables/weather",
      type: "oracle_rollable",
      name: "World weather",
      oracle_type: "table_text",
      rows: [],
    };
    const worldCollection = {
      _id: "oracle_collection:world-1/tables",
      type: "oracle_collection",
      name: "World tables",
      oracle_type: "tables",
      contents: { weather: worldTable },
      collections: {},
    } as unknown as Datasworn.OracleTablesCollection;
    const collections = { [worldCollection._id]: worldCollection };

    const resolved = resolveRules({
      ruleset: ruleset("classic", "edge", "health"),
      expansions: [],
      worldOracleCollections: { worldId: "world-1", collections },
      homebrew: {},
      settings: {},
    });

    // The world's package sits in the tree under the world id, carrying
    // the world's collections, like any other package.
    const worldPackage = resolved.tree["world-1"] as Datasworn.Expansion;
    expect(worldPackage).toBeDefined();
    expect(worldPackage.oracles).toBe(collections);
    // Its tables resolve through the same maps as every package's.
    expect(
      resolved.oracleMaps.oracleRollableMap[
        "oracle_rollable:world-1/tables/weather"
      ],
    ).toBeDefined();
    expect(
      resolved.oracleMaps.oracleCollectionMap[worldCollection._id],
    ).toBeDefined();
    // And its root collections join the root list.
    expect(resolved.rootOracleCollectionIds).toContain(worldCollection._id);
  });

  it("merges a world collection that enhances a base collection, as an expansion's would", () => {
    // The shared merge path processes a package's enhances the same way
    // whatever package it came from: a world collection enhancing a base
    // collection adds its tables to that collection.
    const baseCollection = {
      _id: "oracle_collection:classic/core",
      type: "oracle_collection",
      name: "Classic oracles",
      oracle_type: "tables",
      contents: {
        action: {
          _id: "oracle_rollable:classic/core/action",
          type: "oracle_rollable",
          name: "Classic action",
          oracle_type: "table_text",
          rows: [],
        },
      },
      collections: {},
    } as unknown as Datasworn.OracleTablesCollection;
    const base = {
      ...packageRules("classic", "edge", "health"),
      oracles: { core: baseCollection },
      type: "ruleset",
    } as unknown as Datasworn.Ruleset;

    const enhancingCollection = {
      _id: "oracle_collection:world-1/extra",
      type: "oracle_collection",
      name: "World extra",
      oracle_type: "tables",
      enhances: ["oracle_collection:classic/core"],
      contents: {
        extra: {
          _id: "oracle_rollable:world-1/extra/extra",
          type: "oracle_rollable",
          name: "World extra table",
          oracle_type: "table_text",
          rows: [],
        },
      },
      collections: {},
    } as unknown as Datasworn.OracleTablesCollection;

    const resolved = resolveRules({
      ruleset: base,
      expansions: [],
      worldOracleCollections: {
        worldId: "world-1",
        collections: { [enhancingCollection._id]: enhancingCollection },
      },
      homebrew: {},
      settings: {},
    });

    const merged = resolved.oracleMaps.oracleCollectionMap[
      "oracle_collection:classic/core"
    ] as Datasworn.OracleTablesCollection;
    expect(Object.keys(merged.contents ?? {}).sort()).toEqual([
      "action",
      "extra",
    ]);
  });
});
