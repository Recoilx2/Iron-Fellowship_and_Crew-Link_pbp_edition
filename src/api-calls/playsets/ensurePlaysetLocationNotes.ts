import { getSupabaseClient } from "config/supabase.config";
import { PLAYSET_NOTES_TABLE } from "./_getRef";

/**
 * The public and GM-only note ids for one playset location (#363),
 * either side undefined when its note row does not exist yet.
 */
async function getPlaysetLocationNoteIds(locationId: string): Promise<{
  publicNoteId?: string;
  gmNoteId?: string;
}> {
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_NOTES_TABLE)
    .select("id, gm_only")
    .eq("location_id", locationId);
  if (error) {
    throw error;
  }
  const rows = (data ?? []) as Array<{ id: string; gm_only: boolean }>;
  return {
    publicNoteId: rows.find((row) => !row.gm_only)?.id,
    gmNoteId: rows.find((row) => row.gm_only)?.id,
  };
}

/**
 * Creates the missing note rows for one playset location (#363), so
 * its public and GM-only notes always have a row to hold content.
 * Row-level security allows the inserts only for the playset's
 * creator. A concurrent creator may win the race for a side; that
 * side then resolves to the row that landed.
 */
export async function ensurePlaysetLocationNotes(params: {
  playsetId: string;
  locationId: string;
}): Promise<{ publicNoteId: string; gmNoteId: string }> {
  const { playsetId, locationId } = params;
  const existing = await getPlaysetLocationNoteIds(locationId);
  if (existing.publicNoteId && existing.gmNoteId) {
    return {
      publicNoteId: existing.publicNoteId,
      gmNoteId: existing.gmNoteId,
    };
  }
  const client = getSupabaseClient();
  // The id is generated here, as world notes do, so the insert needs
  // no RETURNING clause and cannot lose a race for the side silently.
  const insertNote = async (gmOnly: boolean): Promise<string> => {
    const id = crypto.randomUUID();
    const { error } = await client.from(PLAYSET_NOTES_TABLE).insert({
      id,
      playset_id: playsetId,
      location_id: locationId,
      gm_only: gmOnly,
    });
    if (error) {
      throw error;
    }
    return id;
  };
  const getOrInsert = async (
    known: string | undefined,
    gmOnly: boolean
  ): Promise<string> => {
    if (known) return known;
    try {
      return await insertNote(gmOnly);
    } catch {
      const reread = await getPlaysetLocationNoteIds(locationId);
      const found = gmOnly ? reread.gmNoteId : reread.publicNoteId;
      if (!found) throw new Error("Failed to create playset note.");
      return found;
    }
  };
  const [publicNoteId, gmNoteId] = await Promise.all([
    getOrInsert(existing.publicNoteId, false),
    getOrInsert(existing.gmNoteId, true),
  ]);
  return { publicNoteId, gmNoteId };
}
