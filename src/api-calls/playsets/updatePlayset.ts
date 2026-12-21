import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import {
  PLAYSETS_TABLE,
  readPlaysetRow,
  type PlaysetTableRow,
} from "./_getRef";

/**
 * Updates a playset's name, description and/or introduction (#362) and
 * returns the row as it now stands. Only the fields given are sent; a
 * name is trimmed and must not be blank. Row-level security allows
 * the update only on the caller's own playsets, so anyone else's row
 * comes back as a failed read. Any failure throws and takes the usual
 * generic message.
 */
export const updatePlayset = createApiFunction<
  {
    playsetId: string;
    name?: string;
    description?: string;
    introduction?: string;
  },
  PlaysetTableRow
>(async (params) => {
  const payload: { name?: string; description?: string; introduction?: string } =
    {};
  if (params.name !== undefined) {
    const name = params.name.trim();
    if (!name) {
      throw new Error("A playset needs a name.");
    }
    payload.name = name;
  }
  if (params.description !== undefined) {
    payload.description = params.description;
  }
  if (params.introduction !== undefined) {
    payload.introduction = params.introduction;
  }
  if (Object.keys(payload).length === 0) {
    throw new Error("Nothing to update on the playset.");
  }
  const { data, error } = await getSupabaseClient()
    .from(PLAYSETS_TABLE)
    .update(payload)
    .eq("id", params.playsetId)
    .select("id,name,creator,description,introduction,created_at,updated_at")
    .single();
  if (error) {
    throw error;
  }
  const row = readPlaysetRow(data);
  if (!row) {
    throw new Error("Failed to update playset.");
  }
  return row;
}, "Failed to update playset.");
