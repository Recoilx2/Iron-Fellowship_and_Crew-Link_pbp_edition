import { getSupabaseClient } from "config/supabase.config";
import {
  noteDocumentName,
  noteDocumentStore,
  worldDescriptionRef,
  type NoteDocumentStore,
} from "api-calls/notes/noteDocument";
import { World } from "./_world.type";
import { WORLDS_TABLE, worldRowToDocument, type WorldRow } from "./_getRef";

/**
 * One-shot read of a world row for export. Returns the document stores
 * read, or null when the person may not see the world. The description
 * bytes are read through the Note document module's bulk saved-copy
 * read (ticket #429), falling back to the row-mapped description when
 * the module has no saved bytes for it.
 */
export async function getWorldForExport(
  worldId: string,
  store: NoteDocumentStore = noteDocumentStore
): Promise<World | null> {
  const { data, error } = await getSupabaseClient()
    .from(WORLDS_TABLE)
    .select("*")
    .eq("id", worldId)
    .maybeSingle();
  if (error || !data) {
    return null;
  }
  const doc = worldRowToDocument(data as unknown as WorldRow);
  try {
    const ref = worldDescriptionRef(worldId);
    const saved = await store.readSavedBytes([ref]);
    const bytes = saved.get(noteDocumentName(ref));
    if (bytes) {
      doc.worldDescription = bytes;
    }
  } catch {
    // Keep the row-mapped description.
  }
  return doc;
}
