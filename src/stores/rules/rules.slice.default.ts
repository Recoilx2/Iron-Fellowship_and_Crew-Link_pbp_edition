import { RulesSliceData } from "./rules.slice.type";

/**
 * Nothing is loaded at import: start-up loads a ruleset by id and fills these
 * in. Consumers render empty until that load finishes.
 */
export const defaultRulesSlice: RulesSliceData = {
  expansionIds: [],
  expansionPackages: [],
  loadedRulesetId: "",
  baseRuleset: undefined,
  rulesetSettings: {},
  rulesetLoadError: undefined,
  progressTracks: [],
  stats: {},
  conditionMeters: {},
  nonLinearMeters: {},
  specialTracks: {},
  impacts: {},
  rootOracleCollectionIds: [],
  oracleMaps: {
    allOraclesMap: {},
    oracleCollectionMap: {},
    nonReplacedOracleCollectionMap: {},
    oracleRollableMap: {},
    nonReplacedOracleRollableMap: {},
    oracleTableRollableMap: {},
    nonReplacedOracleTableRollableMap: {},
  },
  rootMoveCollectionIds: [],
  moveMaps: {
    moveCategoryMap: {},
    nonReplacedMoveCategoryMap: {},
    moveMap: {},
    nonReplacedMoveMap: {},
  },
  assetMaps: {
    assetCollectionMap: {},
    nonReplacedAssetCollectionMap: {},
    assetMap: {},
  },
  worldTruths: {},
};
