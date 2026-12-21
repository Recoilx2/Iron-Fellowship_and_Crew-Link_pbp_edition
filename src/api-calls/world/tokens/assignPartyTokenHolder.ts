import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { TOKENS_TABLE, tokenRowToDocument, type TokenRow } from "./_getRef";
import type { Token } from "./_token.type";

/**
 * Hands a campaign's party token to a player, hands it to another
 * player, or — with no `holderId` — takes it back, so only GMs move it
 * again. GMs of the token's campaign only: the database enforces that,
 * refuses a holder who is not a member of the campaign, and lets no
 * player change the holder column. The holder then moves the token by
 * its cell alone. An update matching no writable row fails here
 * instead of passing silently.
 */
export const assignPartyTokenHolder = createApiFunction<
  { tokenId: string; holderId?: string },
  Token
>(async (params) => {
  const { data, error } = await getSupabaseClient()
    .from(TOKENS_TABLE)
    .update({ holder_id: params.holderId ?? null })
    .eq("id", params.tokenId)
    .select("*")
    .single();
  if (error || !data) {
    throw error ?? new Error("Failed to assign the party token holder.");
  }
  return tokenRowToDocument(data as unknown as TokenRow);
}, "Failed to assign the party token holder.");
