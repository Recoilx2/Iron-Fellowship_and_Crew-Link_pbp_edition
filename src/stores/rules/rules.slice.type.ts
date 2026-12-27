import { Datasworn } from "@datasworn-community/core";
import { HomebrewNonLinearMeterDocument } from "api-calls/homebrew/rules/nonLinearMeters/_homebrewNonLinearMeter.type";

export interface RulesSliceData {
  expansionIds: string[];
  /** The resolved expansion packages, for content scans that need them (#681). */
  expansionPackages: Datasworn.Expansion[];
  loadedRulesetId: string;
  baseRuleset?: Datasworn.Ruleset;
  /** Raw setting values the loaded ruleset carries, as the catalogue returned them. */
  rulesetSettings: Record<string, unknown>;
  /**
   * Why the last load failed, in the catalogue's words (for example a
   * mounted ruleset whose file is gone, #298), or undefined when the last
   * attempted load succeeded. SetRuleset still rejects, so callers keep
   * their own failure handling; this is what a page renders.
   */
  rulesetLoadError?: string;
  mergedRuleset?: Datasworn.Ruleset;
  progressTracks: string[];
  rootOracleCollectionIds: string[];
  stats: Datasworn.Rules["stats"];
  conditionMeters: Datasworn.Rules["condition_meters"];
  nonLinearMeters: Record<string, HomebrewNonLinearMeterDocument>;
  specialTracks: Datasworn.Rules["special_tracks"];
  impacts: Datasworn.Rules["impacts"];
  assetMaps: {
    assetCollectionMap: Record<string, Datasworn.AssetCollection>;
    nonReplacedAssetCollectionMap: Record<string, Datasworn.AssetCollection>;
    assetMap: Record<string, Datasworn.Asset>;
  };
  oracleMaps: {
    allOraclesMap: Record<
      string,
      Datasworn.OracleRollable | Datasworn.OracleCollection
    >;
    oracleCollectionMap: Record<string, Datasworn.OracleCollection>;
    nonReplacedOracleCollectionMap: Record<string, Datasworn.OracleCollection>;
    oracleRollableMap: Record<string, Datasworn.OracleRollable>;
    nonReplacedOracleRollableMap: Record<string, Datasworn.OracleRollable>;
    oracleTableRollableMap: Record<string, Datasworn.OracleRollableTable>;
    nonReplacedOracleTableRollableMap: Record<
      string,
      Datasworn.OracleRollableTable
    >;
  };
  rootMoveCollectionIds: string[];
  moveMaps: {
    moveCategoryMap: Record<string, Datasworn.MoveCategory>;
    nonReplacedMoveCategoryMap: Record<string, Datasworn.MoveCategory>;
    moveMap: Record<string, Datasworn.Move>;
    nonReplacedMoveMap: Record<string, Datasworn.Move>;
  };
  worldTruths: Record<string, Datasworn.Truth>;
}

export interface RulesSliceActions {
  setRuleset: (id: string) => Promise<void>;
  setExpansionIds: (expansionIds: string[]) => void;
  loadIncludedExpansions: (expansionIds: string[]) => Promise<void>;
  rebuildNonLinearMeters: () => void;
  rebuildRules: () => void;
}

export type RulesSlice = RulesSliceData & RulesSliceActions;
