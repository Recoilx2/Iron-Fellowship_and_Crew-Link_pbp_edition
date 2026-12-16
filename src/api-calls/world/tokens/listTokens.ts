import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { TOKENS_TABLE, tokenRowToDocument, type TokenRow } from "./_getRef";
import type { Token } from "./_token.type";

/**
 * The token rows of one campaign on one location, as stored. Shared by
 * `listTokens` below and by the live token listener's re-read
 * (`listenToTokens`), so the two reads cannot drift apart.
 */
export async function fetchTokenRows(
  campaignId: string,
  locationId: string
): Promise<TokenRow[]> {
  const { data, error } = await getSupabaseClient()
    .from(TOKENS_TABLE)
    .select("*")
    .eq("campaign_id", campaignId)
    .eq("location_id", locationId)
    .order("created_at", { ascending: true });
  if (error) {
    throw error;
  }
  return (data ?? []) as unknown as TokenRow[];
}

/**
 * Lists the tokens of one campaign on one location. The database rules
 * return only what the caller may read: a campaign GM reads every token;
 * a player reads tokens on locations shared with players, and an NPC
 * token only when its NPC is shared with players too; anyone else,
 * including a GM of another campaign on the same world, reads nothing.
 */
export const listTokens = createApiFunction<
  { campaignId: string; locationId: string },
  Token[]
>(async (params) => {
  const rows = await fetchTokenRows(params.campaignId, params.locationId);
  return rows.map(tokenRowToDocument);
}, "Failed to load tokens.");
