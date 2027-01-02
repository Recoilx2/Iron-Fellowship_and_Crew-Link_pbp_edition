import type { ChapterFormAdapter } from "components/features/chapters/ChapterForm";
import {
  addAdventureChapter,
  saveAdventureChapter,
} from "api-calls/playsets/adventureChapters";

/**
 * The adventure side of the one chapter form (#884, concurrent writes
 * fixed with #839): its adapter writes through the adventure chapter
 * calls for this adventure, under the id the form fixed when it opened.
 * A new chapter is appended after the adventure's last one and an edit
 * writes the title and summary only, both without a story position from
 * the form, so two creators editing the same adventure at once do not
 * overwrite each other's order. A campaign's copy of the story hands
 * the same form its own adapter, so the form itself names neither side.
 * A refusal rejects, so the form stays open and nothing is written.
 */
export function adventureChapterAdapter(playsetId: string): ChapterFormAdapter {
  return {
    add: async (chapter) => {
      await addAdventureChapter({
        playsetId,
        chapterId: chapter.id,
        title: chapter.title,
        summary: chapter.summary,
      });
    },
    save: async (chapter) => {
      await saveAdventureChapter({
        playsetId,
        chapterId: chapter.id,
        title: chapter.title,
        summary: chapter.summary,
      });
    },
  };
}
