import { getSupabaseClient } from "config/supabase.config";
import { Unsubscribe } from "api-calls/helpers.type";
import {
  broadcastRowsBinding,
  listenToRows,
} from "api-calls/realtime/listenToRows";
import { campaignBroadcastBindings } from "api-calls/realtime/sharedTopics";
import type { Token } from "./_token.type";
import { fetchTokenRows } from "./listTokens";
import {
  TOKENS_TABLE,
  constructTokensChannelName,
  tokenRowToDocument,
  type TokenRow,
} from "./_getRef";

/**
 * Follows one campaign's tokens on one location, live for everyone who
 * may read them. Token changes publish on the locations topic family
 * (#337): readable tokens to the shared topic, hidden ones only to
 * the GM topic, and a refresh when a location or NPC starts or stops
 * being shared (or membership ends). The binding never applies
 * broadcast row data itself (refreshOnly): each accepted change
 * re-reads the tokens through row level security, so a player drops
 * tokens that stop being readable and a GM keeps seeing all of them,
 * on the same listener.
 */
export function listenToTokens(
  campaignId: string,
  locationId: string,
  onTokens: (tokens: Token[]) => void,
  onError: (error: unknown) => void,
  isGM = false
): Unsubscribe {
  const client = getSupabaseClient();

  return listenToRows<TokenRow>({
    client,
    channelName: constructTokensChannelName(campaignId, locationId),
    bindings: campaignBroadcastBindings<TokenRow>(
      campaignId,
      "locations",
      () =>
        broadcastRowsBinding<TokenRow>({
          table: TOKENS_TABLE,
          getKey: (row) => row.id,
          refreshOnly: true,
        }),
      isGM
    ),
    fetchRows: () => fetchTokenRows(campaignId, locationId),
    getKey: (row: TokenRow) => row.id,
    getUpdatedAt: (row: TokenRow) => row.updated_at,
    onRows: (rows: TokenRow[]) => {
      onTokens(rows.map(tokenRowToDocument));
    },
    onError,
  });
}
