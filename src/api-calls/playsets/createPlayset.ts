import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import {
  PLAYSETS_TABLE,
  readPlaysetRow,
  type PlaysetTableRow,
} from "./_getRef";

/**
 * Creates a playset from a name, with the caller as its creator (#389),
 * and returns the new row. The database generates the id and row-level
 * security requires the creator to be the caller, so the new playset
 * is its creator's. Any failure throws and takes the usual generic
 * message.
 */
export const createPlayset = createApiFunction<
  { name: string },
  PlaysetTableRow
>(async (params) => {
  const name = params.name.trim();
  if (!name) {
    throw new Error("A playset needs a name.");
  }
  const client = getSupabaseClient();
  const { data: userData, error: userError } = await client.auth.getUser();
  const uid = userData.user?.id;
  if (userError || !uid) {
    throw userError ?? new Error("Must be signed in to create a playset.");
  }
  const { data, error } = await client
    .from(PLAYSETS_TABLE)
    .insert({ name, creator: uid })
    .select("id,name,creator,description,introduction,created_at,updated_at")
    .single();
  if (error) {
    throw error;
  }
  const row = readPlaysetRow(data);
  if (!row) {
    throw new Error("Failed to create playset.");
  }
  return row;
}, "Failed to create playset.");
