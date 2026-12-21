import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import {
  PLAYSET_LOCATION_GM_DETAILS_COLUMNS,
  PLAYSET_LOCATION_GM_DETAILS_TABLE,
  playsetLocationGMDetailsInputToColumns,
  readPlaysetLocationGMDetailsRow,
  type PlaysetLocationGMDetailsInput,
  type PlaysetLocationGMDetailsTableRow,
} from "./_getRef";

/**
 * Writes one playset location's GM details (#363), creating its single
 * details row on first write, and returns the row as it now stands.
 * Only the fields given are sent. Row-level security allows the write
 * only for the playset's creator. Any failure throws and takes the
 * usual generic message.
 */
export const setPlaysetLocationGMDetails = createApiFunction<
  { locationId: string } & PlaysetLocationGMDetailsInput,
  PlaysetLocationGMDetailsTableRow
>(async (params) => {
  const { locationId, ...input } = params;
  const columns = playsetLocationGMDetailsInputToColumns(input);
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_LOCATION_GM_DETAILS_TABLE)
    .upsert(
      { location_id: locationId, ...columns },
      { onConflict: "location_id" }
    )
    .select(PLAYSET_LOCATION_GM_DETAILS_COLUMNS)
    .single();
  if (error) {
    throw error;
  }
  const row = readPlaysetLocationGMDetailsRow(data);
  if (!row) {
    throw new Error("Failed to save playset location GM details.");
  }
  return row;
}, "Failed to save playset location GM details.");
