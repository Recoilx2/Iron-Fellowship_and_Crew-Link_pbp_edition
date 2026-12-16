import { Token, TokenKind } from "./_token.type";

/**
 * Identifiers and row mapping for tokens. The data layer is the only
 * place that names the backend table; stores and components stay
 * backend-free.
 *
 * Tokens belong to a campaign as well as a location, because a world can
 * be linked to several campaigns: the database rules check the token's
 * own campaign, so one campaign's tokens never show in, or can be
 * changed from, another.
 */

export const TOKENS_TABLE = "tokens";

export function constructTokensChannelName(
  campaignId: string,
  locationId: string
): string {
  return `campaign-tokens:${campaignId}:${locationId}`;
}

export interface TokenRow {
  id: string;
  campaign_id: string;
  location_id: string;
  kind: string;
  character_id: string | null;
  npc_id: string | null;
  holder_id: string | null;
  cell_row: number;
  cell_col: number;
  created_at: string;
  updated_at: string;
}

export function tokenRowToDocument(row: TokenRow): Token {
  return {
    id: row.id,
    campaignId: row.campaign_id,
    locationId: row.location_id,
    kind: row.kind as TokenKind,
    ...(row.character_id ? { characterId: row.character_id } : {}),
    ...(row.npc_id ? { npcId: row.npc_id } : {}),
    ...(row.holder_id ? { holderId: row.holder_id } : {}),
    row: row.cell_row,
    col: row.cell_col,
    createdDate: new Date(row.created_at),
    updatedDate: new Date(row.updated_at),
  };
}
