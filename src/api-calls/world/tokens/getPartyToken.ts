import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { TOKENS_TABLE, tokenRowToDocument, type TokenRow } from "./_getRef";
import { TokenKind, type Token } from "./_token.type";

/**
 * The campaign's party token, wherever in the campaign's world it
 * stands, or null when the campaign has none placed. A campaign holds
 * at most one party token (the database enforces it), so the move that
 * puts it on another location starts here. Row-level security returns
 * only a token the caller may read: a campaign GM reads it on any
 * location, a player only on one shared with players, and anyone else
 * gets null rather than someone else's token.
 */
export const getPartyToken = createApiFunction<{ campaignId: string }, Token | null>(
  async (params) => {
    const { data, error } = await getSupabaseClient()
      .from(TOKENS_TABLE)
      .select("*")
      .eq("campaign_id", params.campaignId)
      .eq("kind", TokenKind.Party)
      .maybeSingle();
    if (error) {
      throw error;
    }
    return data ? tokenRowToDocument(data as unknown as TokenRow) : null;
  },
  "Failed to load the party token."
);
