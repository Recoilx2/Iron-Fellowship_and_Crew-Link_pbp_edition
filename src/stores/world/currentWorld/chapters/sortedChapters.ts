import { WorldChapterRow, compareChapters } from "./listenToWorldChapters";

/**
 * The world's chapters in story order: the stored order, then the older
 * one first, then the id (see `compareChapters`).
 */
export function sortedChapters(chapterMap: {
  [key: string]: WorldChapterRow;
}): WorldChapterRow[] {
  return Object.values(chapterMap).sort(compareChapters);
}
