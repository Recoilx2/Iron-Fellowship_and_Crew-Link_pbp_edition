import { CreateSliceType } from "stores/store.type";
import { ScenesSlice } from "./scenes.slice.type";
import { defaultScenesSlice } from "./scenes.slice.default";
import { listenToWorldScenes } from "./listenToWorldScenes";

/**
 * The loaded world's scenes (#826): the listener fills the map with the
 * world's scenes, and each later change — a co-GM adding a scene,
 * editing one, recording its outcome or deleting it — shows at once,
 * with the shared reconcile timer filling any gap. Scenes are GM-only
 * end to end, so a player's page never starts this listener (see
 * `useListenToWorldScenes`). The map is by id; `sortedScenes` folds in
 * the chapters to list them in story order. The parent slice resets this
 * slice when the world changes or unloads.
 */
export const createScenesSlice: CreateSliceType<ScenesSlice> = (set) => ({
  ...defaultScenesSlice,
  subscribe: (worldId: string, isGM: boolean) => {
    return listenToWorldScenes(
      worldId,
      (scenes) => {
        set((store) => {
          store.worlds.currentWorld.currentWorldScenes.sceneMap =
            Object.fromEntries(scenes.map((scene) => [scene.id, scene]));
          store.worlds.currentWorld.currentWorldScenes.error = undefined;
        });
      },
      (error) => {
        set((store) => {
          store.worlds.currentWorld.currentWorldScenes.error =
            error instanceof Error ? error.message : String(error);
        });
      },
      isGM
    );
  },
  resetStore: () => {
    set((store) => {
      store.worlds.currentWorld.currentWorldScenes = {
        ...store.worlds.currentWorld.currentWorldScenes,
        ...defaultScenesSlice,
      };
    });
  },
});
