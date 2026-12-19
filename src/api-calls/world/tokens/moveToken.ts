import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { TOKENS_TABLE, tokenRowToDocument, type TokenRow } from "./_getRef";
import type { Token } from "./_token.type";

/**
 * Moves a placed token to another cell of its location's map, or —
 * when `locationId` is given — to a cell of another location of its
 * campaign's world. GMs of the token's campaign may move any token,
 * by cell or by location; a player may move only their own character's
 * token, or the party token while they hold it, changing only its
 * cell. The database enforces both (a
 * location outside the campaign's world is refused too), and an
 * update matching no writable row fails here instead of passing
 * silently.
 */
export const moveToken = createApiFunction<
  { tokenId: string; row: number; col: number; locationId?: string },
  Token
>(async (params) => {
  const { data, error } = await getSupabaseClient()
    .from(TOKENS_TABLE)
    .update({
      cell_row: params.row,
      cell_col: params.col,
      ...(params.locationId ? { location_id: params.locationId } : {}),
    })
    .eq("id", params.tokenId)
    .select("*")
    .single();
  if (error || !data) {
    throw error ?? new Error("Failed to move the token.");
  }
  return tokenRowToDocument(data as unknown as TokenRow);
}, "Failed to move the token.");
