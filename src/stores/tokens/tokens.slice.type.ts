import type { Token } from "api-calls/world/tokens/_token.type";

export interface TokensSliceData {
  /**
   * Placed tokens by campaign, then location, then token id. Keyed by
   * campaign because tokens belong to the campaign as well as the
   * location: another campaign on the same world holds its own tokens
   * for the same location.
   */
  tokensByCampaignLocation: Record<
    string,
    Record<string, Record<string, Token>>
  >;
}

export interface TokensSliceActions {
  loadTokens: (campaignId: string, locationId: string) => Promise<void>;
  placeCharacterToken: (
    campaignId: string,
    locationId: string,
    characterId: string,
    row: number,
    col: number
  ) => Promise<Token>;
  placeNpcToken: (
    campaignId: string,
    locationId: string,
    npcId: string,
    row: number,
    col: number
  ) => Promise<Token>;
  moveToken: (
    campaignId: string,
    locationId: string,
    tokenId: string,
    row: number,
    col: number
  ) => Promise<Token>;
  removeToken: (
    campaignId: string,
    locationId: string,
    tokenId: string
  ) => Promise<void>;
  resetStore: () => void;
}

export type TokensSlice = TokensSliceData & TokensSliceActions;
