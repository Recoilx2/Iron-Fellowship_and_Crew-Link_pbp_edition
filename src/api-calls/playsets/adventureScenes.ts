import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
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
 * A save carries the scene id the form chose when it opened and
 * upserts under it: a first save inserts the scene, and a retry after
 * a lost reply updates that same scene instead of adding a second one.
 * The save also carries the chapter the creator picked, so choosing
 * another chapter moves the scene, and the story position it saves at.
 */

/** What the form says when a scene save fails: never the database's wording. */
const SAVE_FAILURE = "Failed to save the scene.";

/** Every text field a scene holds, all Markdown except the title. */
export type AdventureSceneText = Required<PlaysetSceneInput>;

/**
 * Saves one scene of an adventure by hand: its chapter, its story
 * position and its Markdown fields, under the id the form chose.
 * Saving again with the same id updates that scene.
 */
export const saveAdventureScene = createApiFunction<
  {
    playsetId: string;
    sceneId: string;
    chapterId: string;
    /** The scene's position within its chapter. */
    sortOrder: number;
    values: AdventureSceneText;
  },
  void
>(async (params) => {
  const { playsetId, sceneId, chapterId, sortOrder, values } = params;
  const { data, error } = await getSupabaseClient()
    .from(sceneKindDefinition.table)
    .upsert(
      {
        id: sceneId,
        playset_id: playsetId,
        chapter_id: chapterId,
        sort_order: sortOrder,
        ...sceneKindDefinition.inputToColumns(values),
      },
      { onConflict: "id" }
    )
    .select(sceneKindDefinition.columns)
    .single();
  if (error) {
    throw error;
  }
  if (!sceneKindDefinition.readRow(data)) {
    throw new Error(SAVE_FAILURE);
  }
}, SAVE_FAILURE);

/**
 * Writes a new order for one chapter's scenes in one statement: every
 * scene of the chapter gets the position it now holds, so a failure
 * changes nothing. The scenes' own rows are sent whole only in their
 * id, adventure, chapter and position, which is all the order touches.
 */
export const reorderAdventureScenes = createApiFunction<
  { playsetId: string; chapterId: string; sceneIds: string[] },
  void
>(async (params) => {
  const { playsetId, chapterId, sceneIds } = params;
  if (sceneIds.length === 0) {
    return;
  }
  const { data, error } = await getSupabaseClient()
    .from(sceneKindDefinition.table)
    .upsert(
      sceneIds.map((sceneId, index) => ({
        id: sceneId,
        playset_id: playsetId,
        chapter_id: chapterId,
        sort_order: index,
      })),
      { onConflict: "id" }
    )
    .select("id");
  if (error) {
    throw error;
  }
  if ((data ?? []).length !== sceneIds.length) {
    throw new Error(sceneKindDefinition.updateFailure);
  }
}, sceneKindDefinition.updateFailure);

/** Deletes one scene of an adventure. Nothing else hangs off it. */
export const deleteAdventureScene = createApiFunction<
  { playsetId: string; sceneId: string },
  void
>(async (params) => {
  const { data, error } = await getSupabaseClient()
    .from(sceneKindDefinition.table)
    .delete()
    .eq("id", params.sceneId)
    .eq("playset_id", params.playsetId)
    .select("id");
  if (error) {
    throw error;
  }
  if (!data || data.length === 0) {
    throw new Error(sceneKindDefinition.notFoundMessage);
  }
}, sceneKindDefinition.deleteFailure);
