import { getSupabaseClient } from "config/supabase.config";
import { GMNPC, NPC } from "types/NPCs.type";
import type { NoteDocumentStore } from "api-calls/notes/noteDocument";
import { getWorldItemNotesForExport } from "api-calls/world/getWorldItemNotesForExport";
import {
  WORLD_NPCS_TABLE,
  WORLD_NPC_GM_DETAILS_TABLE,
  npcRowToDocument,
  npcGMDetailsRowToDocument,
  type NPCRow,
  type NPCGMDetailsRow,
} from "./_getRef";

export interface NPCExportRecord {
  id: string;
  doc: NPC;
  notes: Uint8Array | null;
  gmNotes: Uint8Array | null;
  gmProperties: Omit<GMNPC, "gmNotes"> | null;
}

/**
 * One-shot bulk read of all NPC documents (and their sub-documents) for
 * export. Note bytes come through the shared world item notes export
 * read (the Note document module's bulk read).
 *
 * - isOwner=true  → reads all NPCs plus public notes, GM notes, and GM
 *                   properties.
 * - isOwner=false → reads only NPCs shared with players, and only public
 *                   notes. GM rows are never fetched.
 */
export async function getAllNPCsForExport(
  worldId: string,
  isOwner: boolean,
  store?: NoteDocumentStore
): Promise<NPCExportRecord[]> {
  const client = getSupabaseClient();
  let query = client.from(WORLD_NPCS_TABLE).select("*").eq("world_id", worldId);
  if (!isOwner) {
    query = query.eq("shared_with_players", true);
  }
  const { data, error } = await query;
  if (error || !data) {
    if (error) throw error;
    return [];
  }
  const rows = data as unknown as NPCRow[];

  const notesByItem = await getWorldItemNotesForExport(
    "npc",
    rows.map((row) => row.id),
    isOwner,
    store
  );

  return Promise.all(
    rows.map(async (row): Promise<NPCExportRecord> => {
      const itemNotes = notesByItem.get(row.id);
      const notes = itemNotes?.notes ?? null;
      if (!isOwner) {
        return {
          id: row.id,
          doc: npcRowToDocument(row),
          notes,
          gmNotes: null,
          gmProperties: null,
        };
      }
      const { data: gmData } = await client
        .from(WORLD_NPC_GM_DETAILS_TABLE)
        .select("*")
        .eq("npc_id", row.id)
        .maybeSingle();
      const gmNotes = itemNotes?.gmNotes ?? null;
      const gmRow = gmData as unknown as NPCGMDetailsRow | null;
      return {
        id: row.id,
        doc: npcRowToDocument(row),
        notes,
        gmNotes,
        gmProperties: gmRow ? npcGMDetailsRowToDocument(gmRow) : null,
      };
    })
  );
}
