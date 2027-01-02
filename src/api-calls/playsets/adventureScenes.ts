import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import {
  ChangedElsewhereError,
  EditedElsewhereError,
} from "functions/concurrentEdits";
import {
  sceneKindDefinition,
  type PlaysetSceneInput,
} from "./adventureKinds/sceneKind";

/**
 * The adventure scene writes (#839, spec #708): the hand-editing calls
 * behind the scene form and the Story section's arrows and Delete,
 * built on the scene kind definition (#822) -- its table, its columns,
 * its input mapper and its messages -- so this module names no column
 * of its own. Row-level security is the adventure creator's, so anyone
 * else's write is refused.
 *
 * More than one creator can have the same adventure open, so no write
 * carries a position or a chapter it read earlier on its own say:
 *
 * - Adding a scene appends it at the end of its chapter, placed by the
 *   database (append_playset_scene), so two scenes added at once take
 *   different places.
 * - Saving an edit writes the content fields only. A save that finds no
 *   row reports the scene as deleted by someone else instead of putting
 *   a blank one back under the id. Its chapter travels only when the
 *   creator chose another one, and then move_playset_scene puts the
 *   scene at the end of that chapter: a chapter the creator did not
 *   touch is never written, so a save cannot put the scene back in the
 *   chapter a co-creator moved it out of, and a reorder by another
 *   creator keeps its place.
 * - A reorder sends one chapter's whole new order to
 *   reorder_playset_scenes, which renumbers it densely only when that
 *   list is still the chapter's own scenes: a scene deleted, added or
 *   moved out by someone else refuses the reorder (ChangedElsewhereError)
 *   rather than putting anything back, so the Story section reloads.
 * - A delete goes through delete_playset_scene, which holds the story
 *   lock every other write holds, so it cannot land inside a reorder's
 *   renumber. Every write of one adventure's story takes that one lock
 *   (an advisory lock on the adventure) first, so they run one at a
 *   time in the database.
 *
 * A first save under a fresh id and a retry of it look the same to the
 * caller, as before: an append whose id is already there updates that
 * scene instead of adding a second.
 */

/** What the form says when a scene save fails: never the database's wording. */
const SAVE_FAILURE = "Failed to save the scene.";

/** What a save says when the scene it edits is gone. */
export const SCENE_DELETED_ELSEWHERE = "This scene was deleted by someone else.";

/**
 * The SQLSTATEs the story order functions raise (#839's migration):
 * 23514 when the list a reorder was given is no longer the chapter's
 * own, 23503 when the chapter named is gone, P0002 when the scene being
 * moved or deleted is gone, and 23505 when an appended id is already
 * there. Not a class-40 code: the request pool retries those, so a
 * refusal that always raises one never returns.
 */
const LIST_CHANGED = "23514";
const CHAPTER_GONE = "23503";
const SCENE_GONE = "P0002";
const ALREADY_THERE = "23505";

/** Every text field a scene holds, all Markdown except the title. */
export type AdventureSceneText = Required<PlaysetSceneInput>;

/** One scene write: which scene, in which adventure, with what text. */
export interface AdventureSceneWrite {
  playsetId: string;
  sceneId: string;
  /**
   * The chapter the scene goes in. Always set when it is added; on an
   * edit, set only when the creator chose another chapter, so a save
   * never puts the scene back in the chapter it was moved out of.
   */
  chapterId?: string;
  values: AdventureSceneText;
}

/**
 * Writes one scene's content and, only when the caller names a chapter,
 * moves it there: the position it holds is the database's, and a
 * reorder or a move by someone else stays as they left it.
 */
async function writeSceneContent(
  params: AdventureSceneWrite
): Promise<void> {
  const { playsetId, sceneId, chapterId, values } = params;
  const client = getSupabaseClient();
  const { data, error } = await client
    .from(sceneKindDefinition.table)
    .update(sceneKindDefinition.inputToColumns(values))
    .eq("id", sceneId)
    .eq("playset_id", playsetId)
    .select("id")
    .maybeSingle();
  if (error) {
    throw error;
  }
  if (!data) {
    // Nothing to update: someone else deleted this scene (or the caller
    // may not see it). Saying so keeps the typed text on screen and
    // never puts a blank scene back under the id.
    throw new EditedElsewhereError(SCENE_DELETED_ELSEWHERE);
  }
  if (chapterId === undefined) {
    return;
  }
  const moved = await client.rpc("move_playset_scene", {
    p_playset_id: playsetId,
    p_scene_id: sceneId,
    p_chapter_id: chapterId,
  });
  if (!moved.error) {
    return;
  }
  if (moved.error.code === SCENE_GONE) {
    throw new EditedElsewhereError(SCENE_DELETED_ELSEWHERE);
  }
  throw moved.error;
}

/**
 * Adds one scene at the end of a chapter: its id is the one the form
 * fixed when it opened, and its place is the chapter's last plus one,
 * read by the database. A second call under the same id -- a retry
 * after a reply lost on the way -- updates that scene instead of adding
 * a copy, and leaves its place alone.
 */
export const addAdventureScene = createApiFunction<
  AdventureSceneWrite & { chapterId: string },
  void
>(async (params) => {
  const { error } = await getSupabaseClient().rpc("append_playset_scene", {
    p_playset_id: params.playsetId,
    p_scene_id: params.sceneId,
    p_chapter_id: params.chapterId,
    p_values: sceneKindDefinition.inputToColumns(params.values),
  });
  if (!error) {
    return;
  }
  if (error.code === ALREADY_THERE) {
    // The first call landed: write this scene's text and leave it where
    // it already is.
    await writeSceneContent({ ...params, chapterId: undefined });
    return;
  }
  throw error;
}, SAVE_FAILURE);

/**
 * Saves an edit of one scene: its content fields, and its chapter when
 * the creator chose another one. It never writes a position, and it
 * refuses -- keeping the creator's text -- when the scene is gone.
 */
export const saveAdventureScene = createApiFunction<AdventureSceneWrite, void>(
  writeSceneContent,
  SAVE_FAILURE
);

/**
 * Writes one chapter's whole new order (#839): the database renumbers
 * the chapter densely, all or nothing, and refuses (ChangedElsewhereError)
 * when the list is not the chapter's own scenes any more.
 */
export const reorderAdventureScenes = createApiFunction<
  { playsetId: string; chapterId: string; sceneIds: string[] },
  void
>(async (params) => {
  const { playsetId, chapterId, sceneIds } = params;
  if (sceneIds.length === 0) {
    return;
  }
  const { error } = await getSupabaseClient().rpc("reorder_playset_scenes", {
    p_playset_id: playsetId,
    p_chapter_id: chapterId,
    p_ordered_ids: sceneIds,
  });
  if (!error) {
    return;
  }
  if (error.code === LIST_CHANGED || error.code === CHAPTER_GONE) {
    throw new ChangedElsewhereError(
      "Someone else changed this chapter's scenes. Reloaded the story."
    );
  }
  throw error;
}, sceneKindDefinition.updateFailure);

/**
 * Deletes one scene of an adventure through its own function (#839), so
 * the delete holds the story lock every other write holds and cannot
 * land inside a reorder. Nothing else hangs off a scene.
 */
export const deleteAdventureScene = createApiFunction<
  { playsetId: string; sceneId: string },
  void
>(async (params) => {
  const { error } = await getSupabaseClient().rpc("delete_playset_scene", {
    p_playset_id: params.playsetId,
    p_scene_id: params.sceneId,
  });
  if (!error) {
    return;
  }
  if (error.code === SCENE_GONE) {
    throw new Error(sceneKindDefinition.notFoundMessage);
  }
  throw error;
}, sceneKindDefinition.deleteFailure);
