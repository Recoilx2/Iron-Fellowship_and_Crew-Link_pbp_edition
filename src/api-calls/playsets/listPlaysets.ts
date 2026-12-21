import { getSupabaseClient } from "config/supabase.config";
import {
  PLAYSETS_TABLE,
  readPlaysetRow,
  type PlaysetTableRow,
} from "./_getRef";

/**
 * Every playset on the server, oldest first (#389): every signed-in
 * user reads every row. A failed read rejects: callers must not mistake
 * a failure for an empty list.
 */
export async function listPlaysets(): Promise<PlaysetTableRow[]> {
  const { data, error } = await getSupabaseClient()
    .from(PLAYSETS_TABLE)
    .select("id,name,creator,description,introduction,created_at,updated_at")
    .order("created_at", { ascending: true });
  if (error) {
    throw new Error(`playsets request failed: ${error.message}`);
  }
  return (data ?? [])
    .map(readPlaysetRow)
    .filter((row): row is PlaysetTableRow => row !== undefined);
}
