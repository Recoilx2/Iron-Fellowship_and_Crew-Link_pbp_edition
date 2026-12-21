import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { PLAYSET_LOCATIONS_TABLE } from "./_getRef";

/**
 * Deletes one playset location (#363) the caller created. Its GM
 * details, notes and note contents go with it through cascade
 * deletes. Row-level security refuses anyone else's row (no row comes
 * back), which fails with the usual generic message. Removing its
 * stored images arrives with the playset-images bucket (#485).
 */
export const deletePlaysetLocation = createApiFunction<
  { locationId: string },
  void
>(async (params) => {
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_LOCATIONS_TABLE)
    .delete()
    .eq("id", params.locationId)
    .select("id");
  if (error) {
    throw error;
  }
  if (!data || data.length === 0) {
    throw new Error("Playset location not found");
  }
}, "Failed to delete playset location.");
