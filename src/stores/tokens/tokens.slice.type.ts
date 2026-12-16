import type { Unsubscribe } from "api-calls/helpers.type";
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
  /**
   * Follows one campaign's tokens on one location live, replacing the
   * location's tokens as readable rows arrive (and emptying them when
   * none remain readable). Returns the unsubscribe function.
   */
  subscribeToTokens: (campaignId: string, locationId: string) => Unsubscribe;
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
  /**
   * Puts the campaign's one party token on this cell of this location:
   * places it when the campaign has none, and moves it there (by cell
   * and location) when it already stands on another location. GMs
   * only; the database enforces that and the one-per-campaign rule.
   */
  placePartyToken: (
    campaignId: string,
    locationId: string,
    row: number,
    col: number
  ) => Promise<Token>;
  /**
   * Moves a token within its location. Moving the party token to
   * another location goes through `placePartyToken` above.
   */
  moveToken: (
    campaignId: string,
    locationId: string,
    tokenId: string,
    row: number,
    col: number
  ) => Promise<Token>;
  /**
   * Hands the party token to a campaign member, or takes it back when
   * no holder is given. GMs only; the database enforces that and that
   * a named holder is a campaign member.
   */
  assignPartyTokenHolder: (
    campaignId: string,
    tokenId: string,
    holderId?: string
  ) => Promise<Token>;
  removeToken: (
    campaignId: string,
    locationId: string,
    tokenId: string
  ) => Promise<void>;
  resetStore: () => void;
}

export type TokensSlice = TokensSliceData & TokensSliceActions;
