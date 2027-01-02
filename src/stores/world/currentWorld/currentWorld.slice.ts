import { CreateSliceType } from "stores/store.type";
import { CurrentWorldSlice } from "./currentWorld.slice.type";
import { defaultCurrentWorldSlice } from "./currentWorld.default.type";
import { createLocationsSlice } from "./locations/locations.slice";
import { updateWorld } from "api-calls/world/updateWorld";
import { createNPCsSlice } from "./npcs/npcs.slice";
import { createLoreSlice } from "./lore/lore.slice";
import { createPlotStepsSlice } from "./plotSteps/plotSteps.slice";
import { createRandomTablesSlice } from "./randomTables/randomTables.slice";
import { createChaptersSlice } from "./chapters/chapters.slice";
import { createScenesSlice } from "./scenes/scenes.slice";
import { createThreatsSlice } from "./threats/threats.slice";
import { updateWorldTruth } from "api-calls/world/updateWorldTruth";

export const createCurrentWorldSlice: CreateSliceType<CurrentWorldSlice> = (
  ...params
) => {
  const [set, getState] = params;
  return {
    ...defaultCurrentWorldSlice,
    currentWorldLocations: createLocationsSlice(...params),
    currentWorldNPCs: createNPCsSlice(...params),
    currentWorldLore: createLoreSlice(...params),
    currentWorldPlotSteps: createPlotStepsSlice(...params),
    currentWorldRandomTables: createRandomTablesSlice(...params),
    currentWorldChapters: createChaptersSlice(...params),
    currentWorldScenes: createScenesSlice(...params),
    currentWorldThreats: createThreatsSlice(...params),
    setCurrentWorldId: (worldId) => {
      const store = getState();
      const previousWorldId = store.worlds.currentWorld.currentWorldId;
      if (worldId && worldId !== previousWorldId) {
        store.worlds.currentWorld.resetStore();
        set((store) => {
          store.worlds.currentWorld.currentWorld =
            store.worlds.worldMap[worldId] ?? undefined;
          store.worlds.currentWorld.currentWorldId = worldId;
        });
      } else if (previousWorldId !== worldId) {
        store.worlds.currentWorld.resetStore();
      }
    },
    updateCurrentWorld: (partialWorld) => {
      const worldId = getState().worlds.currentWorld.currentWorldId;
      if (worldId) {
        return updateWorld({ worldId, partialWorld });
      } else
        return new Promise((res, reject) => {
          reject("No world id defined.");
        });
    },
    updateCurrentWorldTruth: (truthKey, truth) => {
      const worldId = getState().worlds.currentWorld.currentWorldId;
      if (worldId) {
        return updateWorldTruth({
          worldId,
          truthKey,
          truth,
        });
      } else {
        return new Promise((res, reject) => reject("No world id defined."));
      }
    },

    resetStore: () => {
      const state = getState();
      state.worlds.currentWorld.currentWorldLocations.resetStore();
      state.worlds.currentWorld.currentWorldNPCs.resetStore();
      state.worlds.currentWorld.currentWorldLore.resetStore();
      state.worlds.currentWorld.currentWorldPlotSteps.resetStore();
      state.worlds.currentWorld.currentWorldRandomTables.resetStore();
      state.worlds.currentWorld.currentWorldChapters.resetStore();
      state.worlds.currentWorld.currentWorldScenes.resetStore();
      state.worlds.currentWorld.currentWorldThreats.resetStore();
      set((store) => {
        store.worlds.currentWorld = {
          ...store.worlds.currentWorld,
          ...defaultCurrentWorldSlice,
        };
      });
      // The cleared tables leave the rules again (#369).
      getState().rules.rebuildRules();
    },
  };
};
