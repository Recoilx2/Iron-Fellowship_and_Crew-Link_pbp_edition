import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import {
  ChangedElsewhereError,
  EditedElsewhereError,
} from "functions/concurrentEdits";
import { chapterKindDefinition } from "./adventureKinds/chapterKind";

/**
 * The adventure chapter writes (#884), rebuilt after #839's review so a
 * second creator editing the same adventure cannot be clobbered: no
 * write carries a story position the form read when it opened.
 *
 * - Adding a chapter appends it after the adventure's last one, placed
 *   by the database (append_playset_chapter), so two chapters added at
 *   once take different positions.
 * - Saving an edit writes its title and Markdown summary only. A save
 *   that finds no row reports the chapter as deleted by someone else
 *   instead of putting an empty one back under the id.
 * - A reorder sends the whole new story order to
 *   reorder_playset_chapters, which renumbers it densely only when that
 *   list is still the adventure's own chapters: one added or deleted by
 *   someone else refuses the reorder (ChangedElsewhereError) rather
 *   than putting anything back, so the Story section reloads.
 * - A delete goes through delete_playset_chapter, which holds the story
 *   lock every other write holds, so it cannot land inside a reorder.
 *   Every chapter write takes that one lock (an advisory lock on the
 *   adventure) first, so they run one at a time in the database.
 *
 * A first save under a fresh id and a retry of it look the same to the
 * caller, as before: an append whose id is already there updates that
 * chapter instead of adding a second.
 *
 * Row-level security is the adventure creator's, so anyone else's write
 * is refused.
 */

/** What the form's toast says when a chapter save fails: never the database's wording. */
const SAVE_FAILURE = "Failed to save the chapter.";

/** What a save says when the chapter it edits is gone. */
export const CHAPTER_DELETED_ELSEWHERE =
  "This chapter was deleted by someone else.";

/**
 * The SQLSTATEs the story order functions raise (#839's migration):
 * 23514 when the list a reorder was given is no longer the adventure's
 * chapters, 23503 when the adventure is gone, P0002 when the chapter
 * named is gone, and 23505 when an appended id is already there. Not a
 * class-40 code: the request pool retries those, so a refusal that
 * always raises one never returns.
 */
const LIST_CHANGED = "23514";
const PLAYSET_GONE = "23503";
const CHAPTER_GONE = "P0002";
const ALREADY_THERE = "23505";

/** One chapter write: which chapter, in which adventure, with what text. */
export interface AdventureChapterWrite {
  playsetId: string;
  chapterId: string;
  title: string;
  summary: string;
}

/** Writes one chapter's title and summary, and nothing else. */
async function writeChapterContent(
  params: AdventureChapterWrite
): Promise<void> {
  const { playsetId, chapterId, title, summary } = params;
  const { data, error } = await getSupabaseClient()
    .from(chapterKindDefinition.table)
    .update(chapterKindDefinition.inputToColumns({ title, summary }))
    .eq("id", chapterId)
    .eq("playset_id", playsetId)
    .select(chapterKindDefinition.columns)
    .maybeSingle();
  if (error) {
    throw error;
  }
  if (!chapterKindDefinition.readRow(data)) {
    // Nothing to update: someone else deleted this chapter, or the
    // caller may not see it. Saying so never puts an empty one back.
    throw new EditedElsewhereError(CHAPTER_DELETED_ELSEWHERE);
  }
}

/**
 * Adds one chapter after the adventure's last, under the id the form
 * fixed when it opened. A second call under the same id -- a retry
 * after a reply lost on the way -- updates that chapter instead of
 * adding a copy.
 */
export const addAdventureChapter = createApiFunction<
  AdventureChapterWrite,
  void
>(async (params) => {
  const { error } = await getSupabaseClient().rpc("append_playset_chapter", {
    p_playset_id: params.playsetId,
    p_chapter_id: params.chapterId,
    p_title: params.title,
    p_summary: params.summary,
  });
  if (!error) {
    return;
  }
  if (error.code === ALREADY_THERE) {
    await writeChapterContent(params);
    return;
  }
  throw error;
}, SAVE_FAILURE);

/**
 * Saves an edit of one chapter: its title and Markdown summary. It
 * never writes a story position, and it refuses -- keeping the
 * creator's text -- when the chapter is gone.
 */
export const saveAdventureChapter = createApiFunction<
  AdventureChapterWrite,
  void
>(writeChapterContent, SAVE_FAILURE);

/**
 * Writes the adventure's whole new story order (#839): the database
 * renumbers the chapters densely, all or nothing, and refuses
 * (ChangedElsewhereError) when the list is not the adventure's own
 * chapters any more.
 */
export const reorderAdventureChapters = createApiFunction<
  { playsetId: string; chapterIds: string[] },
  void
>(async (params) => {
  const { playsetId, chapterIds } = params;
  if (chapterIds.length === 0) {
    return;
  }
  const { error } = await getSupabaseClient().rpc("reorder_playset_chapters", {
    p_playset_id: playsetId,
    p_ordered_ids: chapterIds,
  });
  if (!error) {
    return;
  }
  if (error.code === LIST_CHANGED || error.code === PLAYSET_GONE) {
    throw new ChangedElsewhereError(
      "Someone else changed the story's chapters. Reloaded the story."
    );
  }
  throw error;
}, chapterKindDefinition.updateFailure);

/**
 * Deletes one chapter of an adventure through its own function (#839),
 * so the delete holds the story lock, as every other write does, and
 * cannot land inside the story's reorder. Its scenes go with it: each
 * scene hangs off its chapter by a foreign key, which the database
 * cascades (the chapters and scenes table, #819).
 */
export const deleteAdventureChapter = createApiFunction<
  { playsetId: string; chapterId: string },
  void
>(async (params) => {
  const { error } = await getSupabaseClient().rpc("delete_playset_chapter", {
    p_playset_id: params.playsetId,
    p_chapter_id: params.chapterId,
  });
  if (!error) {
    return;
  }
  if (error.code === CHAPTER_GONE) {
    throw new Error(chapterKindDefinition.notFoundMessage);
  }
  throw error;
}, chapterKindDefinition.deleteFailure);
