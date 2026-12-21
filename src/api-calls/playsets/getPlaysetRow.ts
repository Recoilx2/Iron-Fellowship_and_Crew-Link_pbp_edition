import { getSupabaseClient } from "config/supabase.config";
import {
  PLAYSETS_TABLE,
  readPlaysetRow,
  type PlaysetTableRow,
} from "./_getRef";

/**
 * One playsets-table row by id (#362) -- name, description and
 * introduction included, so the playset page can show them to every
 * signed-in user -- or undefined when no such row exists. A failed
 * read rejects: callers must not mistake a failure for a missing row.
 */
export async function getPlaysetRow(params: {
  playsetId: string;
}): Promise<PlaysetTableRow | undefined> {
  const { data, error } = await getSupabaseClient()
    .from(PLAYSETS_TABLE)
    .select("id,name,creator,description,introduction,created_at,updated_at")
    .eq("id", params.playsetId)
    .maybeSingle();
  if (error) {
    throw new Error(`playsets request failed: ${error.message}`);
  }
  return data ? readPlaysetRow(data) : undefined;
}
