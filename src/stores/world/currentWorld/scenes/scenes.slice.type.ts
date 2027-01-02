import type { Unsubscribe } from "api-calls/helpers.type";
import type { WorldSceneRow } from "./listenToWorldScenes";

export interface ScenesSliceData {
  /** The world's scenes by id; empty for a player, who never loads them. */
  sceneMap: { [key: string]: WorldSceneRow };
  error?: string;
}

export interface ScenesSliceActions {
  /** `isGM` is the viewer's world-GM answer; only a GM binds the GM topics. */
  subscribe: (worldId: string, isGM: boolean) => Unsubscribe;
  resetStore: () => void;
}

export type ScenesSlice = ScenesSliceData & ScenesSliceActions;
