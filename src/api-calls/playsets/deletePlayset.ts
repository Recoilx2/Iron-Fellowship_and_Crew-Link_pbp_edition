import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { PLAYSETS_TABLE } from "./_getRef";
import { deletePlaysetImageFolder } from "./playsetImages";

/**
 * Deletes a playset the caller created (#362) and its rows. Every object
 * under the playset's folder in `playset-images` goes first (#485): when
 * that removal fails the row is left standing, so no image is orphaned
 * under a deleted playset. Row-level security refuses anyone else's row
 * (no row comes back), which fails with the usual generic message.
 */
export const deletePlayset = createApiFunction<
  { playsetId: string },
  void
>(async (params) => {
  await deletePlaysetImageFolder(params.playsetId);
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
