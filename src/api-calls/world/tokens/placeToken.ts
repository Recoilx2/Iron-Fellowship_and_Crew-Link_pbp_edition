import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { TOKENS_TABLE, tokenRowToDocument, type TokenRow } from "./_getRef";
import type { Token, TokenKind } from "./_token.type";

export interface PlaceTokenParams {
  campaignId: string;
  locationId: string;
  kind: TokenKind;
  characterId?: string;
  npcId?: string;
  holderId?: string;
  row: number;
  col: number;
}

/**
 * Places a token on a location's map cell for one campaign. GMs of the
 * campaign may place any token; a player may place only their own
 * character's token, on a location shared with players. The database
 * enforces both, and refuses a token whose location is outside the
 * campaign's world, whose character is not in the campaign, or whose
 * NPC is not of the campaign's world. An NPC has at most one token per
 * location in a campaign, and a campaign has at most one party token.
 */
export const placeToken = createApiFunction<PlaceTokenParams, Token>(
  async (params) => {
    const { data, error } = await getSupabaseClient()
      .from(TOKENS_TABLE)
      .insert({
        campaign_id: params.campaignId,
        location_id: params.locationId,
        kind: params.kind,
        character_id: params.characterId ?? null,
        npc_id: params.npcId ?? null,
        holder_id: params.holderId ?? null,
        cell_row: params.row,
        cell_col: params.col,
      })
      .select("*")
      .single();
    if (error || !data) {
      throw error ?? new Error("Failed to place the token.");
    }
    return tokenRowToDocument(data as unknown as TokenRow);
  },
  "Failed to place the token."
);
