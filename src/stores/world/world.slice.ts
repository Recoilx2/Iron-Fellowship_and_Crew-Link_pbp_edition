import { CreateSliceType } from "stores/store.type";
import { WorldSlice } from "./world.slice.type";
import { defaultWorldSlice } from "./world.slice.default";
import { listenToUsersWorlds } from "api-calls/world/listenToUsersWorlds";
import { listenToWorld } from "api-calls/world/listenToWorld";
import { createWorld } from "api-calls/world/createWorld";
import { createCurrentWorldSlice } from "./currentWorld/currentWorld.slice";
import { deleteWorld } from "api-calls/world/deleteWorld";
import { updateWorldGuide } from "api-calls/world/updateWorldGuide";
import { profileFor, profileForRulesetId } from "config/rulesetProfile";
import { rulesetSourceFromRules } from "config/rulesetSettings";
import { logError } from "functions/errorReference";
import { currentUserIsGm } from "stores/currentUserIsGm";

export const createWorldSlice: CreateSliceType<WorldSlice> = (...params) => {
  const [set, getState] = params;
  // The loaded world's name labels its random tables' oracle group
  // (#369), so a world document arriving, changing or going away must
  // rebuild the rules even when the tables snapshot already landed
  // (and will not emit again) or the world is renamed live.
  const rebuildRulesForCurrentWorld = (worldId: string) => {
    if (worldId === getState().worlds.currentWorld.currentWorldId) {
      getState().rules.rebuildRules();
    }
  };
  return {
    ...defaultWorldSlice,
    currentWorld: createCurrentWorldSlice(...params),

    subscribeToOwnedWorlds: (uid) => {
      if (!uid) {
        return undefined;
      }
      return listenToUsersWorlds(
        uid,
        {
          onDocChange: (worldId, world) => {
            set((store) => {
              store.worlds.worldMap[worldId] = world;
              if (worldId === store.worlds.currentWorld.currentWorldId) {
                store.worlds.currentWorld.currentWorld = world;
              }
            });
            rebuildRulesForCurrentWorld(worldId);
          },
          onDocRemove: (worldId) => {
            set((store) => {
              delete store.worlds.worldMap[worldId];
              if (worldId === store.worlds.currentWorld.currentWorldId) {
                store.worlds.currentWorld.currentWorld = undefined;
              }
            });
            rebuildRulesForCurrentWorld(worldId);
          },
          onLoaded: () => {
            set((store) => {
              store.worlds.loading = false;
            });
          },
        },
        (error) => {
          logError("world.slice", error);
          set((store) => {
            store.worlds.error = "Failed to load worlds.";
          });
        }
      );
    },
    subscribeToNonOwnedWorlds: (campaignWorldIds, userOwnedWorldIds) => {
      const worldIdsToLoad = campaignWorldIds.filter(
        (worldId) => !userOwnedWorldIds.includes(worldId)
      );

      const unsubscribes = worldIdsToLoad.map((worldId) =>
        listenToWorld(
          worldId,
          (world) => {
            set((store) => {
              if (world) {
                store.worlds.worldMap[worldId] = world;
                if (worldId === store.worlds.currentWorld.currentWorldId) {
                  store.worlds.currentWorld.currentWorld = world;
                }
              } else {
                delete store.worlds.worldMap[worldId];
                if (worldId === store.worlds.currentWorld.currentWorldId) {
                  store.worlds.currentWorld.currentWorld = undefined;
                }
              }
            });
            rebuildRulesForCurrentWorld(worldId);
          },
          (error) => {
            logError("world.slice", error);
          },
          currentUserIsGm(getState())
        )
      );

      return () => {
        unsubscribes.forEach((unsubscribe) => unsubscribe());
      };
    },
    createWorld: () => {
      // Worlds carry no ruleset (decision #277): a new world's setting
      // comes from the creating campaign's ruleset profile, or the
      // character's when there is no campaign. With neither in context
      // (the worlds list page) the fixed classic profile decides
      // (decision #297), never whatever ruleset was last loaded, and
      // unknown rulesets reuse the Ironsworn setting through the
      // generic profile. A copied ruleset's catalogue id is not its
      // package's Datasworn id, so that id alone would read the generic
      // profile for a copy of a shipped game: when the loaded ruleset
      // is this context's ruleset, its package decides instead. A
      // different loaded ruleset never overrides the context.
      const state = getState();
      const rulesetId =
        state.campaigns.currentCampaign.currentCampaign?.rulesetId ??
        state.characters.currentCharacter.currentCharacter?.rulesetId ??
        "classic";
      const loadedSource = rulesetSourceFromRules(state.rules);
      const profile =
        loadedSource.package && loadedSource.id === rulesetId
          ? profileFor(loadedSource.package)
          : profileForRulesetId(rulesetId);
      return createWorld({
        name: "New World",
        settingKey: profile.world.settingKey,
      });
    },
    deleteWorld: (worldId) => {
      return deleteWorld(worldId);
    },
    updateWorldGuide(worldId, guideId, shouldRemove) {
      return updateWorldGuide({
        worldId,
        guideId,
        shouldRemove,
      });
    },
  };
};
