import type { Unsubscribe } from "api-calls/helpers.type";
import type { WorldChapterRow } from "./listenToWorldChapters";

export interface ChaptersSliceData {
  /** The world's chapters by id; empty for a player, who never loads them. */
  chapterMap: { [key: string]: WorldChapterRow };
  error?: string;
}

export interface ChaptersSliceActions {
  /** `isGM` is the viewer's world-GM answer; only a GM binds the GM topics. */
  subscribe: (worldId: string, isGM: boolean) => Unsubscribe;
  resetStore: () => void;
}

export type ChaptersSlice = ChaptersSliceData & ChaptersSliceActions;
