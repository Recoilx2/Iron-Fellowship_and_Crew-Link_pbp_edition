import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import {
  PLAYSET_LOCATION_COLUMNS,
  PLAYSET_LOCATIONS_TABLE,
  playsetLocationInputToColumns,
  readPlaysetLocationRow,
  type PlaysetLocationInput,
  type PlaysetLocationTableRow,
} from "./_getRef";

/**
 * Updates one playset location (#363) and returns the row as it now
 * stands. Only the fields given are sent; a name is trimmed and must
 * not be blank. Row-level security allows the update only on the
 * caller's own playsets, so anyone else's row comes back as a failed
 * read. Any failure throws and takes the usual generic message.
 */
export const updatePlaysetLocation = createApiFunction<
  { locationId: string } & PlaysetLocationInput,
  PlaysetLocationTableRow
>(async (params) => {
  const { locationId, ...input } = params;
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) {
      throw new Error("A playset location needs a name.");
    }
    input.name = name;
  }
  const columns = playsetLocationInputToColumns(input);
  if (Object.keys(columns).length === 0) {
    throw new Error("Nothing to update on the playset location.");
  }
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_LOCATIONS_TABLE)
    .update(columns)
    .eq("id", locationId)
    .select(PLAYSET_LOCATION_COLUMNS)
    .single();
  if (error) {
    throw error;
  }
  const row = readPlaysetLocationRow(data);
  if (!row) {
    throw new Error("Failed to update playset location.");
  }
  return row;
}, "Failed to update playset location.");
