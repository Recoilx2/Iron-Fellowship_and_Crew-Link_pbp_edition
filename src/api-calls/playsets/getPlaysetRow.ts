import { getSupabaseClient } from "config/supabase.config";
import {
  PLAYSETS_TABLE,
  PLAYSET_ROW_COLUMNS,
  readPlaysetRow,
  type PlaysetTableRow,
} from "./_getRef";

/**
 * One playsets-table row by id (#362) -- name, description,
 * introduction, content filter (#375), sharing switch (#828) and
 * archived time (#830)
 * included, so the page shows them to the adventure's creator and, once
 * it is shared, to every signed-in user -- or undefined when no such
 * row exists. A failed
 * read rejects: callers must not mistake a failure for a missing row.
 */
export async function getPlaysetRow(params: {
  playsetId: string;
}): Promise<PlaysetTableRow | undefined> {
  const { data, error } = await getSupabaseClient()
    .from(PLAYSETS_TABLE)
    .select(PLAYSET_ROW_COLUMNS)
    .eq("id", params.playsetId)
    .maybeSingle();
  if (error) {
    throw new Error(`playsets request failed: ${error.message}`);
  }
  return data ? readPlaysetRow(data) : undefined;
}
