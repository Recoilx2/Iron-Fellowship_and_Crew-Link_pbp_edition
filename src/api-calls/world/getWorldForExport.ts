import { getSupabaseClient } from "config/supabase.config";
import { World } from "./_world.type";
import { WORLDS_TABLE, worldRowToDocument, type WorldRow } from "./_getRef";

/**
 * One-shot read of a world row for export. Returns the document stores
 * read, or null when the person may not see the world. The row read
 * carries the description's saved copy, decoded by the row mapping, so
 * this is the export's one read of the row (ticket #474): no second
 * bulk saved-copy read of the same column.
 */
export async function getWorldForExport(
  worldId: string
): Promise<World | null> {
  const { data, error } = await getSupabaseClient()
    .from(WORLDS_TABLE)
    .select("*")
    .eq("id", worldId)
    .maybeSingle();
  if (error || !data) {
    return null;
  }
  return worldRowToDocument(data as unknown as WorldRow);
}
