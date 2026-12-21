import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { PLAYSETS_TABLE } from "./_getRef";

/**
 * Deletes a playset the caller created (#362) and its rows. Row-level
 * security refuses anyone else's row (no row comes back), which fails
 * with the usual generic message. Removing every object under the
 * playset's folder in `playset-images` first arrives with that bucket
 * (#485), which adds the step here ahead of the row delete.
 */
export const deletePlayset = createApiFunction<
  { playsetId: string },
  void
>(async (params) => {
  const { data, error } = await getSupabaseClient()
    .from(PLAYSETS_TABLE)
    .delete()
    .eq("id", params.playsetId)
    .select("id");
  if (error) {
    throw error;
  }
  if (!data || data.length === 0) {
    throw new Error("Playset not found");
  }
}, "Failed to delete playset.");
