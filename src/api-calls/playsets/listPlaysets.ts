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
 * row rules select, so the list is never filtered here. Archived
 * adventures (#833) are filtered in the query parameters: unless
 * `includeArchived` is set, the read asks only for rows whose
 * archived time is null, which is also what keeps an archived
 * adventure out of the New campaign adventure step. A failed read
 * rejects: callers must not mistake a failure for an empty list.
 */
export async function listPlaysets(options?: {
  includeArchived?: boolean;
}): Promise<PlaysetTableRow[]> {
  const query = getSupabaseClient()
    .from(PLAYSETS_TABLE)
    .select(PLAYSET_ROW_COLUMNS);
  const filtered = options?.includeArchived
    ? query
    : query.is("archived_at", null);
  const { data, error } = await filtered.order("created_at", {
    ascending: true,
  });
  if (error) {
    throw new Error(`playsets request failed: ${error.message}`);
  }
  return (data ?? [])
    .map(readPlaysetRow)
    .filter((row): row is PlaysetTableRow => row !== undefined);
}
