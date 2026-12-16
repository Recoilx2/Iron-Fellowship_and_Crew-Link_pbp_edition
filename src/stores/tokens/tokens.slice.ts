import type { CreateSliceType } from "stores/store.type";
import type { TokensSlice } from "./tokens.slice.type";
import { defaultTokensSlice } from "./tokens.slice.default";
import { listenToTokens } from "api-calls/world/tokens/listenToTokens";
import { currentUserIsGm } from "stores/currentUserIsGm";
import { logError } from "functions/errorReference";
import { assignPartyTokenHolder } from "api-calls/world/tokens/assignPartyTokenHolder";
import { getPartyToken } from "api-calls/world/tokens/getPartyToken";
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
  | { kind: TokenKind.Npc; npcId: string }
  | { kind: TokenKind.Party };

export const createTokensSlice: CreateSliceType<TokensSlice> = (
  set,
  getState
) => {
  // Holds the row the API returned under its own location, dropping it
  // from `fromLocationId` when a move carried it to another location.
  const keepToken = (
    campaignId: string,
    token: Token,
    fromLocationId?: string
  ) => {
    set((store) => {
      if (fromLocationId && fromLocationId !== token.locationId) {
        const fromBucket =
          store.tokens.tokensByCampaignLocation[campaignId]?.[fromLocationId];
        if (fromBucket) {
          delete fromBucket[token.id];
        }
      }
      const existing = tokensFor(
        store.tokens.tokensByCampaignLocation,
        campaignId,
        token.locationId
      );
      store.tokens.tokensByCampaignLocation[campaignId] = {
        ...store.tokens.tokensByCampaignLocation[campaignId],
        [token.locationId]: { ...existing, [token.id]: token },
      };
    });
  };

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
        : subject.kind === TokenKind.Npc
          ? { npcId: subject.npcId }
          : {}),
      row,
      col,
    });
    keepToken(campaignId, token);
    return token;
  };

  return {
    ...defaultTokensSlice,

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

    placePartyToken: async (campaignId, locationId, row, col) => {
      // The campaign's one party token may already stand on another
      // location this slice holds (or, failing that, one only the
      // database knows): putting it on this cell then moves it here
      // instead of placing a second one, which the database refuses.
      const byLocation =
        getState().tokens.tokensByCampaignLocation[campaignId] ?? {};
      const known = Object.values(byLocation)
        .flatMap((byTokenId) => Object.values(byTokenId))
        .find((token) => token.kind === TokenKind.Party);
      const existing = known ?? (await getPartyToken({ campaignId }));
      if (!existing) {
        return placeAndStore(
          campaignId,
          locationId,
          { kind: TokenKind.Party },
          row,
          col
        );
      }
      if (
        existing.locationId === locationId &&
        existing.row === row &&
        existing.col === col
      ) {
        return existing;
      }
      const token = await moveToken({
        tokenId: existing.id,
        row,
        col,
        ...(existing.locationId !== locationId ? { locationId } : {}),
      });
      keepToken(campaignId, token, existing.locationId);
      return token;
    },

    moveToken: async (campaignId, locationId, tokenId, row, col) => {
      const token = await moveToken({ tokenId, row, col });
      keepToken(campaignId, token, locationId);
      return token;
    },

    assignPartyTokenHolder: async (campaignId, tokenId, holderId) => {
      const token = await assignPartyTokenHolder({
        tokenId,
        ...(holderId ? { holderId } : {}),
      });
      keepToken(campaignId, token);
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
