import { CreateSliceType } from "stores/store.type";
import { WorldSlice } from "./world.slice.type";
import { defaultWorldSlice } from "./world.slice.default";
import { listenToUsersWorlds } from "api-calls/world/listenToUsersWorlds";
import { listenToWorld } from "api-calls/world/listenToWorld";
import { createWorld } from "api-calls/world/createWorld";
import { createCurrentWorldSlice } from "./currentWorld/currentWorld.slice";
import { deleteWorld } from "api-calls/world/deleteWorld";
import { updateWorldGuide } from "api-calls/world/updateWorldGuide";
import { profileFor } from "config/rulesetProfile";
import { logError } from "functions/errorReference";
import { currentUserIsGm } from "stores/currentUserIsGm";

export const createWorldSlice: CreateSliceType<WorldSlice> = (...params) => {
  const [set, getState] = params;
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
          },
          onDocRemove: (worldId) => {
            set((store) => {
              delete store.worlds.worldMap[worldId];
              if (worldId === store.worlds.currentWorld.currentWorldId) {
                store.worlds.currentWorld.currentWorld = undefined;
              }
            });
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
      // the loaded ruleset's profile decides, and unknown rulesets
      // reuse the Ironsworn setting through the generic profile.
      const state = getState();
      const rulesetId =
        state.campaigns.currentCampaign.currentCampaign?.rulesetId ??
        state.characters.currentCharacter.currentCharacter?.rulesetId;
      const loadedRuleset = state.rules.baseRuleset;
      const sourceRuleset =
        rulesetId && loadedRuleset?._id === rulesetId
          ? loadedRuleset
          : rulesetId
            ? { _id: rulesetId, title: rulesetId }
            : (loadedRuleset ?? { _id: "classic", title: "Ironsworn" });
      const profile = profileFor(sourceRuleset);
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
