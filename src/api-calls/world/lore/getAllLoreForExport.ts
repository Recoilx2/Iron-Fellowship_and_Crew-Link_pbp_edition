import { getSupabaseClient } from "config/supabase.config";
import { Lore } from "types/Lore.type";
import type { NoteDocumentStore } from "api-calls/notes/noteDocument";
import { getWorldItemNotesForExport } from "api-calls/world/getWorldItemNotesForExport";
import { WORLD_LORE_TABLE, loreRowToDocument, type LoreRow } from "./_getRef";

export interface LoreExportRecord {
  id: string;
  doc: Lore;
  notes: Uint8Array | null;
  gmNotes: Uint8Array | null;
}

/**
 * One-shot bulk read of all lore documents (and their notes) for export.
 * Note bytes come through the shared world item notes export read (the
 * Note document module's bulk read).
 *
 * - isOwner=true  → reads all lore plus public notes and GM notes.
 * - isOwner=false → reads only lore shared with players, and only public
 *                   notes. GM notes are never fetched.
 */
export async function getAllLoreForExport(
  worldId: string,
  isOwner: boolean,
  store?: NoteDocumentStore
): Promise<LoreExportRecord[]> {
  const client = getSupabaseClient();
  let query = client.from(WORLD_LORE_TABLE).select("*").eq("world_id", worldId);
  if (!isOwner) {
    query = query.eq("shared_with_players", true);
  }
  const { data, error } = await query;
  if (error || !data) {
    if (error) throw error;
    return [];
  }
  const rows = data as unknown as LoreRow[];

  const notesByItem = await getWorldItemNotesForExport(
    "lore",
    rows.map((row) => row.id),
    isOwner,
    store
  );

  return rows.map((row): LoreExportRecord => {
    const itemNotes = notesByItem.get(row.id);
    return {
      id: row.id,
      doc: loreRowToDocument(row),
      notes: itemNotes?.notes ?? null,
      gmNotes: isOwner ? (itemNotes?.gmNotes ?? null) : null,
    };
  });
}
