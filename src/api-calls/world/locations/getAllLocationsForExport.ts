import { getSupabaseClient } from "config/supabase.config";
import { GMLocation, Location } from "types/Locations.type";
import type { NoteDocumentStore } from "api-calls/notes/noteDocument";
import { getWorldItemNotesForExport } from "api-calls/world/getWorldItemNotesForExport";
import {
  WORLD_LOCATIONS_TABLE,
  WORLD_LOCATION_GM_DETAILS_TABLE,
  locationRowToDocument,
  locationGMDetailsRowToDocument,
  type LocationRow,
  type LocationGMDetailsRow,
} from "./_getRef";

export interface LocationExportRecord {
  id: string;
  doc: Location;
  notes: Uint8Array | null;
  gmNotes: Uint8Array | null;
  gmProperties: Omit<GMLocation, "gmNotes"> | null;
}

/**
 * One-shot bulk read of all location documents (and their sub-documents)
 * for export. Note bytes come through the shared world item notes export
 * read (the Note document module's bulk read).
 *
 * - isOwner=true  → reads all locations plus public notes, GM notes, and GM
 *                   properties.
 * - isOwner=false → reads only locations shared with players, and only
 *                   public notes. GM rows are never fetched.
 */
export async function getAllLocationsForExport(
  worldId: string,
  isOwner: boolean,
  store?: NoteDocumentStore
): Promise<LocationExportRecord[]> {
  const client = getSupabaseClient();
  let query = client
    .from(WORLD_LOCATIONS_TABLE)
    .select("*")
    .eq("world_id", worldId);
  if (!isOwner) {
    query = query.eq("shared_with_players", true);
  }
  const { data, error } = await query;
  if (error || !data) {
    if (error) throw error;
    return [];
  }
  const rows = data as unknown as LocationRow[];

  const notesByItem = await getWorldItemNotesForExport(
    "location",
    rows.map((row) => row.id),
    isOwner,
    store
  );

  return Promise.all(
    rows.map(async (row): Promise<LocationExportRecord> => {
      const itemNotes = notesByItem.get(row.id);
      const notes = itemNotes?.notes ?? null;
      if (!isOwner) {
        return { id: row.id, doc: locationRowToDocument(row), notes, gmNotes: null, gmProperties: null };
      }
      const { data: gmData } = await client
        .from(WORLD_LOCATION_GM_DETAILS_TABLE)
        .select("*")
        .eq("location_id", row.id)
        .maybeSingle();
      const gmNotes = itemNotes?.gmNotes ?? null;
      const gmRow = gmData as unknown as LocationGMDetailsRow | null;
      return {
        id: row.id,
        doc: locationRowToDocument(row),
        notes,
        gmNotes,
        gmProperties: gmRow ? locationGMDetailsRowToDocument(gmRow) : null,
      };
    })
  );
}
