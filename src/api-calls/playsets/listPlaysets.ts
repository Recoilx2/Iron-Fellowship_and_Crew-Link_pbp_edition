import { getSupabaseClient } from "config/supabase.config";
import {
  PLAYSETS_TABLE,
  PLAYSET_ROW_COLUMNS,
  readPlaysetRow,
  type PlaysetTableRow,
} from "./_getRef";

/**
 * Every playset the caller may read, oldest first (#389): their own
 * adventures and the ones shared with the other GMs (#828), which the
 * row rules select, so the list is never filtered here. A failed read
 * rejects: callers must not mistake a failure for an empty list.
 */
export async function listPlaysets(): Promise<PlaysetTableRow[]> {
  const { data, error } = await getSupabaseClient()
    .from(PLAYSETS_TABLE)
    .select(PLAYSET_ROW_COLUMNS)
    .order("created_at", { ascending: true });
  if (error) {
    throw new Error(`playsets request failed: ${error.message}`);
  }
  return (data ?? [])
    .map(readPlaysetRow)
    .filter((row): row is PlaysetTableRow => row !== undefined);
}
