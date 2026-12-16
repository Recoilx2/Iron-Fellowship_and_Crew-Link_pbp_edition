import type { CreateSliceType } from "stores/store.type";
import type { TokensSlice } from "./tokens.slice.type";
import { defaultTokensSlice } from "./tokens.slice.default";
import { listTokens } from "api-calls/world/tokens/listTokens";
import { listenToTokens } from "api-calls/world/tokens/listenToTokens";
import { currentUserIsGm } from "stores/currentUserIsGm";
import { logError } from "functions/errorReference";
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

type PlaceTokenSubject =
  | { kind: TokenKind.Character; characterId: string }
  | { kind: TokenKind.Npc; npcId: string };

export const createTokensSlice: CreateSliceType<TokensSlice> = (
  set,
  getState
) => {
  const placeAndStore = async (
    campaignId: string,
    locationId: string,
    subject: PlaceTokenSubject,
    row: number,
    col: number
  ): Promise<Token> => {
    const token = await placeToken({
      campaignId,
      locationId,
      kind: subject.kind,
      ...(subject.kind === TokenKind.Character
        ? { characterId: subject.characterId }
        : { npcId: subject.npcId }),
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
  };

  return {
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

    subscribeToTokens: (campaignId, locationId) =>
      listenToTokens(
        campaignId,
        locationId,
        (tokens) => {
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
        (error) => {
          logError("tokens.slice", error);
        },
        currentUserIsGm(getState())
      ),

    placeCharacterToken: async (campaignId, locationId, characterId, row, col) =>
      placeAndStore(
        campaignId,
        locationId,
        { kind: TokenKind.Character, characterId },
        row,
        col
      ),

    placeNpcToken: async (campaignId, locationId, npcId, row, col) =>
      placeAndStore(
        campaignId,
        locationId,
        { kind: TokenKind.Npc, npcId },
        row,
        col
      ),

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
  };
};
