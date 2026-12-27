import { Datasworn, IdParser, PrimaryStringId } from "@datasworn-community/core";
import type { HomebrewNonLinearMeterDocument } from "api-calls/homebrew/rules/nonLinearMeters/_homebrewNonLinearMeter.type";
import { idMap } from "data/idMap";
import { collectEmbeddedContent } from "./helpers/collectEmbeddedContent";
import { isFullyReplacingMoveCategory } from "./helpers/isFullyReplacingMoveCategory";
import { parseAssetsIntoMaps } from "./helpers/parseAssetsIntoMaps";
import { parseMovesIntoMaps } from "./helpers/parseMovesIntoMaps";
import { parseOraclesIntoMaps } from "./helpers/parseOraclesIntoMaps";
import { rulesetSourceFromRules, settingFor } from "config/rulesetSettings";
import type { RulesSliceData } from "./rules.slice.type";

type DataswornTree = Parameters<typeof IdParser.getMatches>[1];

/** A selected expansion package and whether it was built from homebrew. */
export interface ResolveRulesExpansion {
  package: Datasworn.Expansion;
  /** Homebrew keeps its headings even when every move replaces one. */
  isHomebrew?: boolean;
}

export interface ResolveRulesHomebrew {
  /**
   * Non-linear condition meters keyed by the homebrew expansion that owns
   * them. The caller decides which expansions are homebrew; the resolver
   * reads no registry.
   */
  nonLinearMeters?: Record<
    string,
    Record<string, HomebrewNonLinearMeterDocument>
  >;
}

export interface ResolveRulesInput {
  ruleset: Datasworn.Ruleset;
  /** The selected expansion packages, in selection order. */
  expansions: ResolveRulesExpansion[];
  /**
   * One world's random tables as oracle collections (#369), already
   * converted by the caller, with the world id the caller converted
   * them under (the Datasworn package key below). They join the
   * oracles last, as a root group of their own, and are absent for a
   * campaign with no world or a world without tables.
   */
  worldOracleCollections?: {
    worldId: string;
    collections: Record<string, Datasworn.OracleTablesCollection>;
  };
  homebrew: ResolveRulesHomebrew;
  /** The base ruleset's raw setting values, as the catalogue loaded them. */
  settings: Record<string, unknown>;
}

/**
 * The rules state the store holds, resolved from its inputs alone. It includes
 * the merged Datasworn tree so the caller can publish it at the edge.
 */
export interface ResolvedRules {
  tree: Record<string, Datasworn.RulesPackage>;
  progressTracks: string[];
  rootOracleCollectionIds: string[];
  oracleMaps: RulesSliceData["oracleMaps"];
  rootMoveCollectionIds: string[];
  moveMaps: RulesSliceData["moveMaps"];
  assetMaps: RulesSliceData["assetMaps"];
  stats: RulesSliceData["stats"];
  conditionMeters: RulesSliceData["conditionMeters"];
  nonLinearMeters: RulesSliceData["nonLinearMeters"];
  specialTracks: RulesSliceData["specialTracks"];
  impacts: RulesSliceData["impacts"];
  worldTruths: RulesSliceData["worldTruths"];
}

/**
 * Resolves the rules state from a base ruleset, the selected expansions and
 * homebrew, and the base ruleset's settings. It reads no module state, so
 * two calls with different rulesets need no reset between them.
 */
export function resolveRules({
  ruleset,
  expansions,
  worldOracleCollections,
  homebrew,
  settings,
}: ResolveRulesInput): ResolvedRules {
  const tree: Record<string, Datasworn.RulesPackage> = {
    [ruleset._id]: ruleset,
  };

  let oracleMaps: RulesSliceData["oracleMaps"] = parseOraclesIntoMaps(
    ruleset.oracles,
    false,
    tree
  );
  let rootOracleCollectionIds = Object.values(ruleset.oracles).map(
    (oracle) => oracle._id
  );

  let moveMaps: RulesSliceData["moveMaps"] = parseMovesIntoMaps(
    ruleset.moves,
    false,
    tree
  );
  let rootMoveCollectionIds = Object.values(ruleset.moves).map(
    (move) => move._id
  );

  let assetMaps: RulesSliceData["assetMaps"] = parseAssetsIntoMaps(
    ruleset.assets,
    tree
  );
  let stats = ruleset.rules.stats;
  let conditionMeters = ruleset.rules.condition_meters;
  let specialTracks = ruleset.rules.special_tracks;
  let impacts = ruleset.rules.impacts;
  let worldTruths = ruleset.truths ?? {};

  expansions.forEach(({ package: expansion, isHomebrew = false }) => {
    tree[expansion._id] = expansion;

    const expansionMoveMaps = parseMovesIntoMaps(
      expansion.moves,
      false,
      tree
    );
    const expansionAssetMaps = parseAssetsIntoMaps(expansion.assets, tree);

    ({ oracleMaps, rootOracleCollectionIds } = mergePackageOracles(
      oracleMaps,
      rootOracleCollectionIds,
      expansion.oracles,
      tree
    ));

    moveMaps = mergeMoveMaps(moveMaps, expansionMoveMaps, tree);
    rootMoveCollectionIds = rootMoveCollectionIds.concat(
      Object.values(expansion.moves)
        .filter(
          (move) =>
            !move.enhances &&
            !move.replaces &&
            // Homebrew keeps its headings. An author named that
            // collection deliberately, and while they are still
            // building it, it can hold nothing but replacements.
            (isHomebrew ||
              !isFullyReplacingMoveCategory(move, moveMaps.nonReplacedMoveMap))
        )
        .map((move) => move._id)
    );

    assetMaps = mergeAssetMaps(assetMaps, expansionAssetMaps, tree);

    stats = { ...stats, ...expansion.rules?.stats };
    conditionMeters = {
      ...conditionMeters,
      ...expansion.rules?.condition_meters,
    };
    specialTracks = {
      ...specialTracks,
      ...expansion.rules?.special_tracks,
    };
    impacts = { ...impacts, ...expansion.rules?.impacts };
    worldTruths = { ...worldTruths, ...expansion.truths };
  });

  if (worldOracleCollections) {
    // Rolling resolves oracles through the Datasworn tree (#369):
    // the world's collections sit under a package keyed by the world
    // id they were converted with, joining through the same path as
    // every other package. Only the oracles are read back through the
    // tree, so the package's other branches stay empty.
    const { worldId, collections: worldCollections } = worldOracleCollections;
    const [worldCollection] = Object.values(worldCollections);
    if (worldCollection) {
      tree[worldId] = worldOraclePackage(
        worldId,
        worldCollection.name,
        worldCollections
      );
    }
    ({ oracleMaps, rootOracleCollectionIds } = mergePackageOracles(
      oracleMaps,
      rootOracleCollectionIds,
      worldCollections,
      tree
    ));
  }

  ({ moveMaps, oracleMaps } = collectEmbeddedContent(
    moveMaps,
    assetMaps,
    oracleMaps
  ));

  return {
    tree,
    progressTracks: settingFor(
      rulesetSourceFromRules({
        loadedRulesetId: ruleset._id,
        baseRuleset: ruleset,
        rulesetSettings: settings,
      }),
      "progressTracks",
    ),
    rootOracleCollectionIds,
    oracleMaps,
    rootMoveCollectionIds,
    moveMaps,
    assetMaps,
    stats,
    conditionMeters,
    nonLinearMeters: resolveNonLinearMeters(homebrew),
    specialTracks,
    impacts,
    worldTruths,
  };
}

/**
 * The Datasworn package a world's oracle collections sit under in the
 * tree (#369): keyed by the world id they were converted with, the way
 * a homebrew expansion sits under its own id, so rolling resolves the
 * world's tables through the tree like any other package's. Only the
 * oracles are read back through the tree, so the package's other
 * branches and the metadata fields the type requires stay empty.
 */
function worldOraclePackage(
  worldId: string,
  title: string,
  oracles: Record<string, Datasworn.OracleTablesCollection>
): Datasworn.Expansion {
  return {
    _id: worldId,
    type: "expansion",
    datasworn_version: "0.3.0",
    title,
    authors: [],
    date: "",
    url: "",
    license: null,
    oracles,
    moves: {},
    assets: {},
    ruleset: "",
  };
}

/**
 * One package's oracles joining the resolved state: parsed into maps
 * against the tree, merged over what resolved so far, and the package's
 * root collections — neither replacing nor enhancing — appended to the
 * root list. Expansions and a world's oracle collections join through
 * this one path.
 */
function mergePackageOracles(
  oracleMaps: RulesSliceData["oracleMaps"],
  rootOracleCollectionIds: string[],
  oracles: Record<string, Datasworn.OracleTablesCollection>,
  tree: DataswornTree
): {
  oracleMaps: RulesSliceData["oracleMaps"];
  rootOracleCollectionIds: string[];
} {
  const packageOracleMaps = parseOraclesIntoMaps(oracles, false, tree);
  return {
    oracleMaps: mergeOracleMaps(oracleMaps, packageOracleMaps, tree),
    rootOracleCollectionIds: rootOracleCollectionIds.concat(
      Object.values(oracles)
        .filter((oracle) => !oracle.replaces && !oracle.enhances)
        .map((oracle) => oracle._id)
    ),
  };
}

/** Merges the homebrew non-linear meters in the same order the store used. */
export function resolveNonLinearMeters(
  homebrew: ResolveRulesHomebrew
): RulesSliceData["nonLinearMeters"] {
  let nonLinearMeters: RulesSliceData["nonLinearMeters"] = {};

  Object.values(homebrew.nonLinearMeters ?? {}).forEach((meters) => {
    nonLinearMeters = { ...nonLinearMeters };
    Object.keys(meters)
      .sort((m1, m2) => meters[m1].label.localeCompare(meters[m2].label))
      .forEach((meterKey) => {
        nonLinearMeters[meterKey] = meters[meterKey];
      });
  });

  return nonLinearMeters;
}

function mergeOracleMaps(
  base: RulesSliceData["oracleMaps"],
  expansion: RulesSliceData["oracleMaps"],
  tree: DataswornTree
): RulesSliceData["oracleMaps"] {
  const allOraclesMap = {
    ...base.allOraclesMap,
    ...expansion.allOraclesMap,
  };
  const oracleCollectionMap = {
    ...base.oracleCollectionMap,
    ...expansion.oracleCollectionMap,
  };
  const nonReplacedOracleCollectionMap = {
    ...base.nonReplacedOracleCollectionMap,
    ...expansion.nonReplacedOracleCollectionMap,
  };
  const oracleRollableMap = {
    ...base.oracleRollableMap,
    ...expansion.oracleRollableMap,
  };
  const nonReplacedOracleRollableMap = {
    ...base.nonReplacedOracleRollableMap,
    ...expansion.nonReplacedOracleRollableMap,
  };
  const oracleTableRollableMap = {
    ...base.oracleTableRollableMap,
    ...expansion.oracleTableRollableMap,
  };
  const nonReplacedOracleTableRollableMap = {
    ...base.nonReplacedOracleTableRollableMap,
    ...expansion.nonReplacedOracleTableRollableMap,
  };

  Object.keys(expansion.oracleCollectionMap).forEach((collectionKey) => {
    const collection = expansion.oracleCollectionMap[collectionKey];
    if (collection.enhances) {
      collection.enhances.forEach((enhances) => {
        let enhancesId = enhances;
        if (!enhancesId.startsWith("oracle_collection")) {
          enhancesId = idMap[enhancesId] ?? enhancesId;
        }
        if (enhancesId.startsWith("oracle_collection")) {
          const replaceMatches = IdParser.getMatches(
            enhancesId as PrimaryStringId,
            tree
          );
          replaceMatches.forEach((val, key) => {
            if (val.type === "oracle_collection") {
              const newContents: Record<string, Datasworn.OracleRollable> = {
                ...oracleCollectionMap[key].contents,
              };
              Object.entries(collection.contents)
                .filter(([, oracle]) => !oracle.replaces)
                .forEach(([oracleKey, oracle]) => {
                  newContents[oracleKey] = oracle;
                });

              oracleCollectionMap[key] = {
                ...oracleCollectionMap[key],
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                contents: newContents as any,
              };

              if (val.oracle_type !== "table_shared_rolls") {
                const newCollections: Record<
                  string,
                  Datasworn.OracleCollection
                > = {
                  ...((
                    oracleCollectionMap[key] as Datasworn.OracleTablesCollection
                  ).collections ?? {}),
                };
                Object.entries(
                  (collection as Datasworn.OracleTablesCollection)
                    .collections ?? {}
                )
                  .filter(([, oracle]) => !oracle.replaces && !oracle.enhances)
                  .forEach(([oracleKey, oracle]) => {
                    newCollections[oracleKey] = oracle;
                  });
                oracleCollectionMap[key] = {
                  ...oracleCollectionMap[key],
                  collections: newCollections,
                } as Datasworn.OracleTablesCollection;
              }
            }
          });
        }
      });
    }
  });

  return {
    allOraclesMap,
    oracleCollectionMap,
    nonReplacedOracleCollectionMap,
    oracleRollableMap,
    nonReplacedOracleRollableMap,
    oracleTableRollableMap,
    nonReplacedOracleTableRollableMap,
  };
}

function mergeMoveMaps(
  base: RulesSliceData["moveMaps"],
  expansion: RulesSliceData["moveMaps"],
  tree: DataswornTree
): RulesSliceData["moveMaps"] {
  const moveCategoryMap = {
    ...base.moveCategoryMap,
    ...expansion.moveCategoryMap,
  };
  const nonReplacedMoveCategoryMap = {
    ...base.nonReplacedMoveCategoryMap,
    ...expansion.nonReplacedMoveCategoryMap,
  };
  const moveMap = {
    ...base.moveMap,
    ...expansion.moveMap,
  };
  const nonReplacedMoveMap = {
    ...base.nonReplacedMoveMap,
    ...expansion.nonReplacedMoveMap,
  };

  Object.keys(expansion.moveCategoryMap).forEach((collectionKey) => {
    const collection = expansion.moveCategoryMap[collectionKey];
    if (collection.enhances) {
      collection.enhances.forEach((enhances) => {
        let enhancesId = enhances;
        if (!enhancesId.startsWith("move_category")) {
          enhancesId = idMap[enhancesId] ?? enhancesId;
        }
        if (enhancesId.startsWith("move_category")) {
          const replaceMatches = IdParser.getMatches(
            enhancesId as PrimaryStringId,
            tree
          );
          replaceMatches.forEach((val, key) => {
            if (val.type === "move_category") {
              const newContents: Record<string, Datasworn.Move> = {
                ...moveCategoryMap[key].contents,
              };
              Object.entries(collection.contents)
                .filter(([, move]) => !move.replaces)
                .forEach(([moveKey, move]) => {
                  newContents[moveKey] = move;
                });

              const newCategories: Record<string, Datasworn.MoveCategory> = {
                ...moveCategoryMap[key].collections,
              };
              Object.entries(collection.collections)
                .filter(([, move]) => !move.replaces && !move.enhances)
                .forEach(([moveKey, move]) => {
                  newCategories[moveKey] = move;
                });

              moveCategoryMap[key] = {
                ...moveCategoryMap[key],
                contents: newContents,
                collections: newCategories,
              };
            }
          });
        }
      });
    }
  });

  return {
    moveCategoryMap,
    nonReplacedMoveCategoryMap,
    moveMap,
    nonReplacedMoveMap,
  };
}

function mergeAssetMaps(
  base: RulesSliceData["assetMaps"],
  expansion: RulesSliceData["assetMaps"],
  tree: DataswornTree
): RulesSliceData["assetMaps"] {
  const combinedAssetCollectionMap = {
    ...base.assetCollectionMap,
    ...expansion.assetCollectionMap,
  };
  const combinedNonReplacedAssetCollectionMap = {
    ...base.nonReplacedAssetCollectionMap,
    ...expansion.nonReplacedAssetCollectionMap,
  };
  const combinedAssetMap = {
    ...base.assetMap,
    ...expansion.assetMap,
  };

  Object.keys(expansion.assetCollectionMap).forEach((collectionKey) => {
    const collection = expansion.assetCollectionMap[collectionKey];
    if (collection.enhances) {
      collection.enhances.forEach((enhances) => {
        let enhancesId = enhances;
        if (!enhancesId.startsWith("asset_collection")) {
          enhancesId = idMap[enhancesId] ?? enhancesId;
        }
        if (enhancesId.startsWith("asset_collection")) {
          const replaceMatches = IdParser.getMatches(
            enhancesId as PrimaryStringId,
            tree
          );
          replaceMatches.forEach((val, key) => {
            if (val.type === "asset_collection") {
              const newContents: Record<string, Datasworn.Asset> = {
                ...combinedAssetCollectionMap[key].contents,
              };
              Object.entries(collection.contents)
                .filter(([, asset]) => !asset.replaces)
                .forEach(([assetKey, asset]) => {
                  newContents[assetKey] = {
                    ...asset,
                    category: val.name.replace("Assets", ""),
                  };
                });

              combinedAssetCollectionMap[key] = {
                ...combinedAssetCollectionMap[key],
                contents: newContents,
              };
            }
          });
        }
      });
    }
  });

  return {
    assetCollectionMap: combinedAssetCollectionMap,
    nonReplacedAssetCollectionMap: combinedNonReplacedAssetCollectionMap,
    assetMap: combinedAssetMap,
  };
}
