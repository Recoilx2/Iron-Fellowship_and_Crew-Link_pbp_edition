import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";

/**
 * Undoes an advance (#1389): the experience comes back, the asset it
 * added goes, the assets it completed open again, and a note says so.
 * The database allows a GM of the character's campaign, or the owner of
 * a character outside any campaign, and nobody else.
 */
export const undoCharacterAdvance = createApiFunction<
  { advanceId: string },
  void
>(async ({ advanceId }) => {
  const { error } = await getSupabaseClient().rpc("undo_character_advance", {
    p_advance_id: advanceId,
  });
  if (error) {
    throw error;
  }
}, "Could not undo the advance.");
