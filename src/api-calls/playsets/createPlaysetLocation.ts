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
 * Adds one location (#363) to a playset the caller created and returns
 * its row. Content arrives through the builder or import (later
 * tickets), which insert through here; row-level security lets only
 * the playset's creator write, and the database refuses a parent
 * location from another playset. Any failure throws and takes the
 * usual generic message.
 */
export const createPlaysetLocation = createApiFunction<
  { playsetId: string } & PlaysetLocationInput,
  PlaysetLocationTableRow
>(async (params) => {
  const { playsetId, ...input } = params;
  const name = input.name?.trim() ?? "";
  if (!name) {
    throw new Error("A playset location needs a name.");
  }
  const columns = playsetLocationInputToColumns({ ...input, name });
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_LOCATIONS_TABLE)
    .insert({ playset_id: playsetId, ...columns })
    .select(PLAYSET_LOCATION_COLUMNS)
    .single();
  if (error) {
    throw error;
  }
  const row = readPlaysetLocationRow(data);
  if (!row) {
    throw new Error("Failed to create playset location.");
  }
  return row;
}, "Failed to create playset location.");
