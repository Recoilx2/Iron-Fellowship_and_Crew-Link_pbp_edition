import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { PLAYSET_NPCS_TABLE } from "./_getRef";
import { deletePlaysetItemImageFolder } from "./playsetImages";

/**
 * Deletes one playset NPC (#364) the caller created. Its stored images
 * go first (#485): when that removal fails the row is left standing.
 * Its GM details, notes and note contents go with the row through
 * cascade deletes. Row-level security refuses anyone else's row (no
 * row comes back), which fails with the usual generic message.
 */
export const deletePlaysetNPC = createApiFunction<{ npcId: string }, void>(
  async (params) => {
    const client = getSupabaseClient();
    const { data: parent, error: parentError } = await client
      .from(PLAYSET_NPCS_TABLE)
      .select("playset_id")
      .eq("id", params.npcId)
      .maybeSingle();
    if (parentError) {
      throw parentError;
    }
    if (parent?.playset_id) {
      await deletePlaysetItemImageFolder(parent.playset_id, params.npcId);
    }
    const { data, error } = await client
      .from(PLAYSET_NPCS_TABLE)
      .delete()
      .eq("id", params.npcId)
      .select("id");
    if (error) {
      throw error;
    }
    if (!data || data.length === 0) {
      throw new Error("Playset NPC not found");
    }
  },
  "Failed to delete playset NPC."
);
