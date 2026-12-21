import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { PLAYSET_LOCATIONS_TABLE } from "./_getRef";
import { deletePlaysetItemImageFolder } from "./playsetImages";

/**
 * Deletes one playset location (#363) the caller created. Its stored
 * images go first (#485): when that removal fails the row is left
 * standing. Its GM details, notes and note contents go with the row
 * through cascade deletes. Row-level security refuses anyone else's
 * row (no row comes back), which fails with the usual generic message.
 */
export const deletePlaysetLocation = createApiFunction<
  { locationId: string },
  void
>(async (params) => {
  const client = getSupabaseClient();
  const { data: parent, error: parentError } = await client
    .from(PLAYSET_LOCATIONS_TABLE)
    .select("playset_id")
    .eq("id", params.locationId)
    .maybeSingle();
  if (parentError) {
    throw parentError;
  }
  if (parent?.playset_id) {
    await deletePlaysetItemImageFolder(
      parent.playset_id,
      params.locationId
    );
  }
  const { data, error } = await client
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
