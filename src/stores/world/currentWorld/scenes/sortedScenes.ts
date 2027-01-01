import type { WorldChapterRow } from "stores/world/currentWorld/chapters/listenToWorldChapters";
import { sortedChapters } from "stores/world/currentWorld/chapters/sortedChapters";
import type { WorldSceneRow } from "./listenToWorldScenes";
import { compareScenes } from "./listenToWorldScenes";

/**
 * The world's scenes in story order (#826): their chapter's order
 * first, then the scene's own order, then the older one first and the
 * id, so scenes seeded with one order still list stably.
 *
 * A scene whose chapter is not loaded yet (its chapter arrived in
 * another snapshot, or the chapter was deleted moments ago) lists after
 * the loaded chapters rather than disappearing, ordered by its chapter
 * id so the row stays in one place between renders.
 */
export function sortedScenes(
  sceneMap: { [key: string]: WorldSceneRow },
  chapterMap: { [key: string]: WorldChapterRow } = {}
): WorldSceneRow[] {
  const chapterRank = new Map<string, number>();
  sortedChapters(chapterMap).forEach((chapter, index) => {
    chapterRank.set(chapter.id, index);
  });

  return Object.values(sceneMap).sort((a, b) => {
    const rankA = chapterRank.get(a.chapter_id);
    const rankB = chapterRank.get(b.chapter_id);
    if (rankA !== rankB) {
      if (rankA === undefined) {
        return 1;
      }
      if (rankB === undefined) {
        return -1;
      }
      return rankA - rankB;
    }
    if (rankA === undefined && a.chapter_id !== b.chapter_id) {
      return a.chapter_id.localeCompare(b.chapter_id);
    }
    return compareScenes(a, b);
  });
}
