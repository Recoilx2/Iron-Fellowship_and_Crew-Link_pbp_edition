import { CreateSliceType } from "stores/store.type";
import { ChaptersSlice } from "./chapters.slice.type";
import { defaultChaptersSlice } from "./chapters.slice.default";
import { listenToWorldChapters } from "./listenToWorldChapters";

/**
 * The loaded world's chapters (#826): the listener fills the map with
 * the world's chapters, and each later change — a co-GM adding a
 * chapter, renaming one or deleting it — shows at once, with the
 * shared reconcile timer filling any gap. Chapters are GM-only end to
 * end, so a player's page never starts this listener (see
 * `useListenToWorldChapters`). The parent slice resets this slice when
 * the world changes or unloads.
 */
export const createChaptersSlice: CreateSliceType<ChaptersSlice> = (set) => ({
  ...defaultChaptersSlice,
  subscribe: (worldId: string, isGM: boolean) => {
    return listenToWorldChapters(
      worldId,
      (chapters) => {
        set((store) => {
          store.worlds.currentWorld.currentWorldChapters.chapterMap =
            Object.fromEntries(chapters.map((chapter) => [chapter.id, chapter]));
          store.worlds.currentWorld.currentWorldChapters.error = undefined;
        });
      },
      (error) => {
        set((store) => {
          store.worlds.currentWorld.currentWorldChapters.error =
            error instanceof Error ? error.message : String(error);
        });
      },
      isGM
    );
  },
  resetStore: () => {
    set((store) => {
      store.worlds.currentWorld.currentWorldChapters = {
        ...store.worlds.currentWorld.currentWorldChapters,
        ...defaultChaptersSlice,
      };
    });
  },
});
