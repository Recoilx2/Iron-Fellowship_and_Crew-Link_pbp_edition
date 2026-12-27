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
import { load as loadRuleset } from "data/rulesetCatalogue";
import { logError } from "functions/errorReference";
import { convertWorldRandomTablesToOracleCollections } from "functions/convertWorldRandomTablesToOracleCollections";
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
  // Only the latest setRuleset request may write the store: switching
  // campaigns quickly must not let a slower earlier load win (#455).
  let latestSetRulesetRequest = 0;

  return {
    ...defaultRulesSlice,

    setRuleset: async (id) => {
      const request = ++latestSetRulesetRequest;
      set((store) => {
        store.rules.rulesetLoadError = undefined;
      });
      let loaded;
      try {
        loaded = await loadRuleset(id);
      } catch (e) {
        if (request === latestSetRulesetRequest) {
          // No ruleset is loaded any more: keeping the previous one would
          // let the campaign play by the wrong rules in silence (#298).
          // The error is recorded for the page to show, and still thrown
          // for callers that handle failures themselves.
          const message = e instanceof Error ? e.message : String(e);
          set((store) => {
            // Assign the data fields only: the slice's actions live on
            // this same object and must survive the reset.
            Object.assign(store.rules, defaultRulesSlice, {
              expansionIds: store.rules.expansionIds,
              rulesetLoadError: message,
            });
          });
        }
        throw e;
      }
      if (request !== latestSetRulesetRequest) {
        return;
      }
      set((store) => {
        store.rules.loadedRulesetId = id;
        store.rules.baseRuleset = loaded.package;
        store.rules.rulesetSettings = { ...loaded.settings };
        store.rules.rulesetLoadError = undefined;
      });
      getState().rules.rebuildRules();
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

      // The loaded world's random tables roll as oracles (#369): one
      // collection grouped under the world's name, rebuilt whenever
      // the tables or the world change. No world, or no tables, adds
      // no group.
      const currentWorldState = state.worlds?.currentWorld;
      const worldTables = Object.values(
        currentWorldState?.currentWorldRandomTables?.randomTableMap ?? {},
      );
      const worldOracleCollections =
        currentWorldState?.currentWorldId &&
        currentWorldState.currentWorld?.name &&
        worldTables.length > 0
          ? {
              worldId: currentWorldState.currentWorldId,
              collections: convertWorldRandomTablesToOracleCollections(
                currentWorldState.currentWorldId,
                currentWorldState.currentWorld.name,
                worldTables,
              ),
            }
          : undefined;

      const resolved = resolveRules({
        ruleset: baseRuleset,
        expansions,
        worldOracleCollections,
        homebrew: {
          nonLinearMeters: collectHomebrewNonLinearMeters(
            expansionIds,
            state.homebrew.collections,
          ),
        },
        settings: state.rules.rulesetSettings,
      });

      // The store owns the one piece of module state the resolver cannot:
      // the global Datasworn tree consumers read.
      IdParser.tree = resolved.tree;

      set((store) => {
        store.rules.expansionPackages = expansions.map((e) => e.package);
        store.rules.progressTracks = resolved.progressTracks;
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
