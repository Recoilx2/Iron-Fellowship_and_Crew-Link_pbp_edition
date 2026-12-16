import type { CreateSliceType } from "stores/store.type";
import type { TokensSlice } from "./tokens.slice.type";
import { defaultTokensSlice } from "./tokens.slice.default";
import { listTokens } from "api-calls/world/tokens/listTokens";
import { moveToken } from "api-calls/world/tokens/moveToken";
import { placeToken } from "api-calls/world/tokens/placeToken";
import { removeToken } from "api-calls/world/tokens/removeToken";
import { TokenKind } from "api-calls/world/tokens/_token.type";
import type { Token } from "api-calls/world/tokens/_token.type";

function tokensFor(
  state: Record<string, Record<string, Record<string, Token>>>,
  campaignId: string,
  locationId: string
): Record<string, Token> {
  return state[campaignId]?.[locationId] ?? {};
}

export const createTokensSlice: CreateSliceType<TokensSlice> = (set) => ({
  ...defaultTokensSlice,

  loadTokens: async (campaignId, locationId) => {
    const tokens = await listTokens({ campaignId, locationId });
    set((store) => {
      const byTokenId: Record<string, Token> = {};
      for (const token of tokens) {
        byTokenId[token.id] = token;
      }
      store.tokens.tokensByCampaignLocation[campaignId] = {
        ...store.tokens.tokensByCampaignLocation[campaignId],
        [locationId]: byTokenId,
      };
    });
  },

  placeCharacterToken: async (campaignId, locationId, characterId, row, col) => {
    const token = await placeToken({
      campaignId,
      locationId,
      kind: TokenKind.Character,
      characterId,
      row,
      col,
    });
    set((store) => {
      const existing = tokensFor(
        store.tokens.tokensByCampaignLocation,
        campaignId,
        locationId
      );
      store.tokens.tokensByCampaignLocation[campaignId] = {
        ...store.tokens.tokensByCampaignLocation[campaignId],
        [locationId]: { ...existing, [token.id]: token },
      };
    });
    return token;
  },

  moveToken: async (campaignId, locationId, tokenId, row, col) => {
    const token = await moveToken({ tokenId, row, col });
    set((store) => {
      const existing = tokensFor(
        store.tokens.tokensByCampaignLocation,
        campaignId,
        locationId
      );
      store.tokens.tokensByCampaignLocation[campaignId] = {
        ...store.tokens.tokensByCampaignLocation[campaignId],
        [locationId]: { ...existing, [token.id]: token },
      };
    });
    return token;
  },

  removeToken: async (campaignId, locationId, tokenId) => {
    await removeToken({ tokenId });
    set((store) => {
      const byLocation = store.tokens.tokensByCampaignLocation[campaignId];
      const byTokenId = byLocation?.[locationId];
      if (byTokenId) {
        delete byTokenId[tokenId];
      }
    });
  },

  resetStore: () => {
    set((store) => {
      store.tokens = { ...store.tokens, ...defaultTokensSlice };
    });
  },
});
