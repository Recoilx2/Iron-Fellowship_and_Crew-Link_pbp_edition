import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { chapterKindDefinition } from "./adventureKinds/chapterKind";

/**
 * The adventure chapter writes (#884): the hand-editing calls behind
 * the chapter form and the Story section's arrows and Delete, built
 * on the chapter kind definition (#822) -- its table, its columns,
 * its input mapper and its messages -- so this module names no
 * column of its own. Row-level security is the adventure creator's,
 * so anyone else's write is refused.
 *
 * A save carries the chapter id the form chose when it opened and
 * upserts under it: a first save inserts the chapter, and a retry
 * after a lost reply updates that same chapter instead of adding a
 * second one.
 */

/** What the form's toast says when a chapter save fails: never the database's wording. */
const SAVE_FAILURE = "Failed to save the chapter.";

/**
 * Saves one chapter of an adventure by hand: its title and Markdown
 * summary, under the id the form chose, at the story position the
 * form opened with. Saving again with the same id updates that
 * chapter.
 */
export const saveAdventureChapter = createApiFunction<
  {
    playsetId: string;
    chapterId: string;
    title: string;
    summary: string;
    sortOrder: number;
  },
  void
>(async (params) => {
  const { playsetId, chapterId, title, summary, sortOrder } = params;
  const { data, error } = await getSupabaseClient()
    .from(chapterKindDefinition.table)
    .upsert(
      {
        id: chapterId,
        playset_id: playsetId,
        sort_order: sortOrder,
        ...chapterKindDefinition.inputToColumns({ title, summary }),
      },
      { onConflict: "id" }
    )
    .select(chapterKindDefinition.columns)
    .single();
  if (error) {
    throw error;
  }
  if (!chapterKindDefinition.readRow(data)) {
    throw new Error(SAVE_FAILURE);
  }
}, SAVE_FAILURE);

/**
 * Writes a new story order in one statement: every chapter of the
 * adventure gets the position it now holds, so a failure changes
 * nothing. The chapters' own rows are sent whole only in their id,
 * adventure and position, which is all the order touches.
 */
export const reorderAdventureChapters = createApiFunction<
  { playsetId: string; chapterIds: string[] },
  void
>(async (params) => {
  const { playsetId, chapterIds } = params;
  if (chapterIds.length === 0) {
    return;
  }
  const { data, error } = await getSupabaseClient()
    .from(chapterKindDefinition.table)
    .upsert(
      chapterIds.map((chapterId, index) => ({
        id: chapterId,
        playset_id: playsetId,
        sort_order: index,
      })),
      { onConflict: "id" }
    )
    .select("id");
  if (error) {
    throw error;
  }
  if ((data ?? []).length !== chapterIds.length) {
    throw new Error(chapterKindDefinition.updateFailure);
  }
}, chapterKindDefinition.updateFailure);

/**
 * Deletes one chapter of an adventure. Its scenes go with it: each
 * scene hangs off its chapter by a foreign key, which the database
 * cascades (the chapters and scenes table, #819).
 */
export const deleteAdventureChapter = createApiFunction<
  { playsetId: string; chapterId: string },
  void
>(async (params) => {
  const { data, error } = await getSupabaseClient()
    .from(chapterKindDefinition.table)
    .delete()
    .eq("id", params.chapterId)
    .eq("playset_id", params.playsetId)
    .select("id");
  if (error) {
    throw error;
  }
  if (!data || data.length === 0) {
    throw new Error(chapterKindDefinition.notFoundMessage);
  }
}, chapterKindDefinition.deleteFailure);
