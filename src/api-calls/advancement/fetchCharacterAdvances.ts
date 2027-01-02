import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import type { CharacterAdvance } from "./_advance.type";

export const CHARACTER_ADVANCES_TABLE = "character_advances";

interface CharacterAdvanceRow {
  id: string;
  character_id: string;
  asset_id: string;
  asset_name: string;
  new_row_id: string | null;
  from_row_ids: string[];
  xp: number;
  created_at: string;
}

export function characterAdvanceFromRow(
  row: CharacterAdvanceRow,
): CharacterAdvance {
  return {
    id: row.id,
    characterId: row.character_id,
    assetId: row.asset_id,
    assetName: row.asset_name,
    newRowId: row.new_row_id,
    fromRowIds: row.from_row_ids ?? [],
    xp: row.xp,
    createdAt: row.created_at,
  };
}

/**
 * The advances of a character that have not been undone, oldest first.
 * Whoever can read the character can read them.
 */
export const fetchCharacterAdvances = createApiFunction<
  { characterId: string },
  CharacterAdvance[]
>(async ({ characterId }) => {
  const { data, error } = await getSupabaseClient()
    .from(CHARACTER_ADVANCES_TABLE)
    .select("*")
    .eq("character_id", characterId)
    .is("undone_at", null)
    .order("created_at", { ascending: true });
  if (error) {
    throw error;
  }
  return ((data ?? []) as unknown as CharacterAdvanceRow[]).map(
    characterAdvanceFromRow,
  );
}, "Could not load the character's advances.");
