import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { TOKENS_TABLE, tokenRowToDocument, type TokenRow } from "./_getRef";
import type { Token } from "./_token.type";

/**
 * Moves a placed token to another cell of its location's map. GMs of
 * the token's campaign may move any token; a player may move only
 * their own character's token, changing only its cell. The database
 * enforces both, and an update matching no writable row fails here
 * instead of passing silently.
 */
export const moveToken = createApiFunction<
  { tokenId: string; row: number; col: number },
  Token
>(async (params) => {
  const { data, error } = await getSupabaseClient()
    .from(TOKENS_TABLE)
    .update({ cell_row: params.row, cell_col: params.col })
    .eq("id", params.tokenId)
    .select("*")
    .single();
  if (error || !data) {
    throw error ?? new Error("Failed to move the token.");
  }
  return tokenRowToDocument(data as unknown as TokenRow);
}, "Failed to move the token.");
