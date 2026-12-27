import type { CreateSliceType } from "stores/store.type";
import type { TokensSlice } from "./tokens.slice.type";
import { defaultTokensSlice } from "./tokens.slice.default";
import { listenToTokens } from "api-calls/world/tokens/listenToTokens";
import { currentUserIsGm } from "stores/currentUserIsGm";
import { logError } from "functions/errorReference";
import { postJourneyPrompt } from "api-calls/chat/postJourneyPrompt";
import { advanceJourneyCounter } from "api-calls/world/tokens/advanceJourneyCounter";
import { assignPartyTokenHolder } from "api-calls/world/tokens/assignPartyTokenHolder";
import { getPartyToken } from "api-calls/world/tokens/getPartyToken";
import { moveToken } from "api-calls/world/tokens/moveToken";
import { placeToken } from "api-calls/world/tokens/placeToken";
import { removeToken } from "api-calls/world/tokens/removeToken";
import { TokenKind } from "api-calls/world/tokens/_token.type";
import type { Token } from "api-calls/world/tokens/_token.type";
import { getCurrentRuleset, settingFor } from "config/rulesetSettings";
import {
  JOURNEY_PROMPT_SIGNAL,
  hexStepsBetween,
  type HexCell,
} from "functions/journeyCounter";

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

  // The mover's client advances the campaign's journey counter for a
  // party-token move within one location (#341): the hex steps come
  // from the token's old and new cells, and the database adds them to
  // the counter and resets it at the setting's N. When it signals,
  // this same client posts the journey prompt once (#346) — other
  // clients see the token move but never post, because only the
  // mover's client advances the counter. A failed advance or post
  // never unmoves the token — the move already stands — so it is
  // logged, not thrown.
  const advanceJourney = async (
    campaignId: string,
    from: HexCell,
    to: Token
  ) => {
    const journeyPrompt = settingFor(getCurrentRuleset(), "journeyPrompt");
    if (!journeyPrompt) {
      return;
    }
    const steps = hexStepsBetween(from, to);
    if (steps <= 0) {
      return;
    }
    try {
      const signal = await advanceJourneyCounter({
        campaignId,
        steps,
        hexes: journeyPrompt.hexes,
      });
      if (signal === JOURNEY_PROMPT_SIGNAL) {
        const moveName =
          getState().rules?.moveMaps?.moveMap?.[journeyPrompt.moveId]?.name;
        await postJourneyPrompt({
          campaignId,
          moveId: journeyPrompt.moveId,
          ...(moveName ? { moveName } : {}),
        });
      }
    } catch (error) {
      logError("tokens.slice", error);
    }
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
      // A move within the location counts toward the journey; putting
      // the token on another location adds nothing.
      if (existing.locationId === locationId) {
        await advanceJourney(campaignId, existing, token);
      }
      return token;
    },

    moveToken: async (campaignId, locationId, tokenId, row, col) => {
      const before =
        tokensFor(
          getState().tokens.tokensByCampaignLocation,
          campaignId,
          locationId
        )[tokenId];
      // A player still shown here as the party token's holder may
      // already have been relieved of it: the GM's reassignment
      // reaches this slice over realtime, which lags the click that
      // follows the GM's own map. Moving then matches no writable
      // row (the database allows only the current holder), and the
      // API call logs that expected refusal as a failure (#631).
      // So a non-GM party move re-reads the holder first and refuses
      // locally — thrown here, never through the API wrapper, so no
      // failure is logged and the caller's catch stays silent.
      const uid = getState().auth?.uid;
      if (
        before?.kind === TokenKind.Party &&
        uid &&
        !currentUserIsGm(getState())
      ) {
        const current = await getPartyToken({ campaignId });
        if (
          !current ||
          current.id !== tokenId ||
          current.holderId !== uid
        ) {
          throw new Error("Party token holder changed.");
        }
      }
      const token = await moveToken({ tokenId, row, col });
      keepToken(campaignId, token, locationId);
      // Only a party token's move counts toward the journey, and
      // only from a cell this slice held it on: character and NPC
      // moves never advance the counter.
      if (before && token.kind === TokenKind.Party) {
        await advanceJourney(campaignId, before, token);
      }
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
