import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { sceneKindDefinition } from "api-calls/playsets/adventureKinds/sceneKind";

interface Params {
  worldId: string;
  sceneId: string;
}

/**
 * Puts one of a world's scenes in play (#851): the scene's status
 * becomes `in_play` and the database's status trigger records when it
 * changed (`status_changed_at`, restamped on every status change — the
 * same trigger the scene tables were built with, #819). Only a world GM
 * may write: the scene tables' row rules let nobody else update a row,
 * so a player's call changes nothing and is reported as a failure
 * rather than a silent no-op. Several scenes can be in play at once,
 * so nothing here clears another scene's status. Live listeners carry
 * the change to every GM's page, this one's included.
 */
export const putSceneInPlay = createApiFunction<Params, void>(
  async (params) => {
    const { worldId, sceneId } = params;
    const client = getSupabaseClient();
    const { data, error } = await client
      .from(sceneKindDefinition.worldTable)
      .update({ status: "in_play" })
      .eq("id", sceneId)
      .eq("world_id", worldId)
      .select("id");
    if (error || !data || data.length === 0) {
      throw error ?? new Error("Failed to put the scene in play.");
    }
  },
  "Failed to put the scene in play."
);
