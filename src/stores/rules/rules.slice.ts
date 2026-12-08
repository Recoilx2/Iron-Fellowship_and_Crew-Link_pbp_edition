import { CreateSliceType } from "stores/store.type";
import { RulesSlice } from "./rules.slice.type";
import { defaultRulesSlice } from "./rules.slice.default";
import { IdParser } from "@datasworn-community/core";
import type { HomebrewEntry } from "stores/homebrew/homebrew.slice.type";
import {
  defaultExpansions,
  loadIncludedExpansion,
  thirdPartyExpansions,
} from "data/rulesets";
import { bootstrapRules } from "data/bootstrapRules";
import { getActiveRulesetId } from "data/activeRuleset";
import { getBaseRulesDefaults } from "./baseRules";
import { logError } from "functions/errorReference";
import {
  resolveNonLinearMeters,
  resolveRules,
  ResolveRulesExpansion,
  ResolveRulesHomebrew,
} from "./resolveRules";

type HomebrewNonLinearMeters = NonNullable<
  ResolveRulesHomebrew["nonLinearMeters"]
>;

export const createRulesSlice: CreateSliceType<RulesSlice> = (
  set,
  getState,
) => {
  return {
    ...defaultRulesSlice,

    setBaseRuleset: (ruleset) => {
      set((store) => {
        store.rules.baseRuleset = ruleset;
      });

      const state = getState();
      state.rules.rebuildRules();
    },

    setExpansionIds: (expansionIds) => {
      set((store) => {
        store.rules.expansionIds = expansionIds;
      });
      getState().rules.rebuildRules();
      getState()
        .rules.loadIncludedExpansions(expansionIds)
        .catch((e) => logError("rules.slice", e));
    },

    loadBaseRuleset: async () => {
      // Bootstrap registers mounted packages first: a replacing ruleset
      // changes the active id, its branding/mechanics and the derived
      // defaults before the store publishes them to consumers.
      const ruleset = await bootstrapRules();
      const defaults = getBaseRulesDefaults();
      set((store) => {
        store.rules.activeRulesetId = getActiveRulesetId();
        store.rules.baseRuleset = ruleset;
        store.rules.progressTracks = defaults.progressTracks;
        store.rules.stats = defaults.stats;
        store.rules.conditionMeters = defaults.conditionMeters;
        store.rules.specialTracks = defaults.specialTracks;
        store.rules.impacts = defaults.impacts;
        store.rules.rootOracleCollectionIds = defaults.rootOracleCollectionIds;
        store.rules.oracleMaps = defaults.oracleMaps;
        store.rules.rootMoveCollectionIds = defaults.rootMoveCollectionIds;
        store.rules.moveMaps = defaults.moveMaps;
        store.rules.assetMaps = defaults.assetMaps;
        store.rules.worldTruths = defaults.worldTruths ?? {};
      });
      getState().rules.rebuildRules();
    },

    loadIncludedExpansions: async (expansionIds) => {
      const loadedExpansions = await Promise.all(
        expansionIds.map((expansionId) => loadIncludedExpansion(expansionId)),
      );

      if (loadedExpansions.some(Boolean)) {
        getState().rules.rebuildRules();
      }
    },

    rebuildNonLinearMeters: () => {
      set((store) => {
        store.rules.nonLinearMeters = resolveNonLinearMeters({
          nonLinearMeters: collectHomebrewNonLinearMeters(
            store.rules.expansionIds,
            store.homebrew.collections,
          ),
        });
      });
    },

    rebuildWorldTruths: () => {
      set((store) => {
        const baseRulesetTruths = store.rules.baseRuleset?.truths;
        if (baseRulesetTruths) {
          store.rules.worldTruths = baseRulesetTruths;
        }
      });
    },
    rebuildRules: () => {
      const state = getState();
      const expansionIds = state.rules.expansionIds;
      const baseRuleset = state.rules.baseRuleset;

      if (!baseRuleset) {
        return;
      }

      const expansions: ResolveRulesExpansion[] = [];

      expansionIds.forEach((expansionId) => {
        const includedExpansion =
          defaultExpansions[expansionId] ?? thirdPartyExpansions[expansionId];

        if (includedExpansion) {
          expansions.push({ package: includedExpansion });
          return;
        }

        const homebrewExpansion = state.homebrew.expansions[expansionId];
        if (homebrewExpansion) {
          expansions.push({ package: homebrewExpansion, isHomebrew: true });
        }
      });

      const resolved = resolveRules({
        ruleset: baseRuleset,
        expansions,
        homebrew: {
          nonLinearMeters: collectHomebrewNonLinearMeters(
            expansionIds,
            state.homebrew.collections,
          ),
        },
        mechanics: { progressTracks: getBaseRulesDefaults().progressTracks },
      });

      // The store owns the one piece of module state the resolver cannot:
      // the global Datasworn tree consumers read.
      IdParser.tree = resolved.tree;

      set((store) => {
        store.rules.progressTracks = resolved.progressTracks;
        store.rules.activeRulesetId = getActiveRulesetId();
        store.rules.oracleMaps = resolved.oracleMaps;
        store.rules.rootOracleCollectionIds = resolved.rootOracleCollectionIds;

        store.rules.moveMaps = resolved.moveMaps;
        store.rules.rootMoveCollectionIds = resolved.rootMoveCollectionIds;

        store.rules.assetMaps = resolved.assetMaps;

        store.rules.stats = resolved.stats;
        store.rules.conditionMeters = resolved.conditionMeters;
        store.rules.nonLinearMeters = resolved.nonLinearMeters;
        store.rules.specialTracks = resolved.specialTracks;
        store.rules.impacts = resolved.impacts;
        store.rules.worldTruths = resolved.worldTruths;
      });
    },
  };
};

/** Homebrew meters for the selected expansions that no included registry owns. */
function collectHomebrewNonLinearMeters(
  expansionIds: string[],
  collections: Record<string, HomebrewEntry>,
): HomebrewNonLinearMeters {
  const nonLinearMeters: HomebrewNonLinearMeters = {};

  expansionIds.forEach((expansionId) => {
    if (!defaultExpansions[expansionId] && !thirdPartyExpansions[expansionId]) {
      nonLinearMeters[expansionId] =
        collections[expansionId]?.nonLinearMeters?.data ?? {};
    }
  });

  return nonLinearMeters;
}
