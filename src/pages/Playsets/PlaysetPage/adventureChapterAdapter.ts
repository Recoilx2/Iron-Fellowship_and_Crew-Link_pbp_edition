import type {
  ChapterSaveAdapter,
  SavedChapter,
} from "components/features/chapters/ChapterForm";
import { saveAdventureChapter } from "api-calls/playsets/adventureChapters";

/**
 * The adventure side of the one chapter form (#884): its save adapter
 * writes through the adventure chapter calls, for this adventure,
 * under the id the form fixed when it opened and at the story
 * position the chapter holds (the next one for a new chapter). A
 * campaign's copy of the story hands the same form its own adapter,
 * so the form itself names neither side. A refusal rejects, so the
 * form stays open and nothing is written.
 */
export function adventureChapterAdapter(params: {
  playsetId: string;
  /** The story position this chapter saves at. */
  sortOrder: number;
}): { save: ChapterSaveAdapter } {
  return {
    save: async (chapter: SavedChapter) => {
      await saveAdventureChapter({
        playsetId: params.playsetId,
        chapterId: chapter.id,
        title: chapter.title,
        summary: chapter.summary,
        sortOrder: params.sortOrder,
      });
    },
  };
}
