import { beforeEach, describe, expect, it, vi } from "vitest";

import { assignPartyTokenHolder } from "api-calls/world/tokens/assignPartyTokenHolder";
import { getPartyToken } from "api-calls/world/tokens/getPartyToken";
import { listenToTokens } from "api-calls/world/tokens/listenToTokens";
import { moveToken } from "api-calls/world/tokens/moveToken";
import { placeToken } from "api-calls/world/tokens/placeToken";
import { removeToken } from "api-calls/world/tokens/removeToken";
import { TokenKind, type Token } from "api-calls/world/tokens/_token.type";
import { createTokensSlice } from "stores/tokens/tokens.slice";
import { defaultTokensSlice } from "stores/tokens/tokens.slice.default";
import type {
  TokensSlice,
  TokensSliceData,
} from "stores/tokens/tokens.slice.type";

vi.mock("api-calls/world/tokens/assignPartyTokenHolder");
vi.mock("api-calls/world/tokens/getPartyToken");
vi.mock("api-calls/world/tokens/listenToTokens");
vi.mock("api-calls/world/tokens/moveToken");
vi.mock("api-calls/world/tokens/placeToken");
vi.mock("api-calls/world/tokens/removeToken");

const mockedAssignPartyTokenHolder = vi.mocked(assignPartyTokenHolder);
const mockedGetPartyToken = vi.mocked(getPartyToken);
const mockedListenToTokens = vi.mocked(listenToTokens);
const mockedMoveToken = vi.mocked(moveToken);
const mockedPlaceToken = vi.mocked(placeToken);
const mockedRemoveToken = vi.mocked(removeToken);

function token(overrides: Partial<Token> = {}): Token {
  return {
    id: "token-1",
    campaignId: "campaign-1",
    locationId: "location-1",
    kind: TokenKind.Character,
    characterId: "character-1",
    row: 2,
    col: 3,
    createdDate: new Date("2026-12-15T00:00:00Z"),
    updatedDate: new Date("2026-12-15T00:00:00Z"),
    ...overrides,
  };
}

// Seam under test: the tokens slice holds one campaign's tokens for one
// location. Placement, movement and removal go to the database through
// the tokens API (stubbed here; the live tests cover the rules), and the
// slice reflects exactly what the API returned.
function setUpSlice() {
  const draft: { tokens: TokensSliceData } = {
    tokens: { ...defaultTokensSlice, tokensByCampaignLocation: {} },
  };
  const set = (fn: (store: typeof draft) => void) => {
    fn(draft);
  };
  const slice = createTokensSlice(
    set as never,
    (() => draft) as never,
    undefined as never
  ) as unknown as TokensSlice;
  return { draft, slice };
}

describe("tokens slice", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("places a character token and keeps the row the API returned", async () => {
    const { draft, slice } = setUpSlice();
    const placed = token({ id: "token-2", characterId: "character-9", row: 0, col: 1 });
    mockedPlaceToken.mockResolvedValue(placed);

    const result = await slice.placeCharacterToken(
      "campaign-1",
      "location-1",
      "character-9",
      0,
      1
    );

    expect(result).toBe(placed);
    expect(mockedPlaceToken).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      locationId: "location-1",
      kind: TokenKind.Character,
      characterId: "character-9",
      row: 0,
      col: 1,
    });
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]?.[
        "token-2"
      ]
    ).toBe(placed);
  });

  it("places an NPC token and keeps the row the API returned", async () => {
    const { draft, slice } = setUpSlice();
    const placed = token({
      id: "token-3",
      kind: TokenKind.Npc,
      npcId: "npc-9",
      characterId: undefined,
      row: 0,
      col: 1,
    });
    mockedPlaceToken.mockResolvedValue(placed);

    const result = await slice.placeNpcToken(
      "campaign-1",
      "location-1",
      "npc-9",
      0,
      1
    );

    expect(result).toBe(placed);
    expect(mockedPlaceToken).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      locationId: "location-1",
      kind: TokenKind.Npc,
      npcId: "npc-9",
      row: 0,
      col: 1,
    });
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]?.[
        "token-3"
      ]
    ).toBe(placed);
  });

  it("places the party token when the campaign has none", async () => {
    const { draft, slice } = setUpSlice();
    const placed = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      row: 1,
      col: 2,
    });
    mockedGetPartyToken.mockResolvedValue(null);
    mockedPlaceToken.mockResolvedValue(placed);

    const result = await slice.placePartyToken(
      "campaign-1",
      "location-1",
      1,
      2
    );

    expect(result).toBe(placed);
    expect(mockedGetPartyToken).toHaveBeenCalledWith({
      campaignId: "campaign-1",
    });
    expect(mockedPlaceToken).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      locationId: "location-1",
      kind: TokenKind.Party,
      row: 1,
      col: 2,
    });
    expect(mockedMoveToken).not.toHaveBeenCalled();
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]?.[
        "party-1"
      ]
    ).toBe(placed);
  });

  it("moves the party token to this location when it stands on another one the slice already holds", async () => {
    const { draft, slice } = setUpSlice();
    const standing = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      locationId: "location-2",
      row: 0,
      col: 0,
    });
    const moved = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      locationId: "location-1",
      row: 3,
      col: 4,
    });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-2": { "party-1": standing } },
    };
    mockedMoveToken.mockResolvedValue(moved);

    const result = await slice.placePartyToken(
      "campaign-1",
      "location-1",
      3,
      4
    );

    expect(result).toBe(moved);
    expect(mockedMoveToken).toHaveBeenCalledWith({
      tokenId: "party-1",
      row: 3,
      col: 4,
      locationId: "location-1",
    });
    expect(mockedPlaceToken).not.toHaveBeenCalled();
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-2"]
    ).toEqual({});
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]?.[
        "party-1"
      ]
    ).toBe(moved);
  });

  it("moves the party token to this location when the slice does not hold it yet", async () => {
    const { draft, slice } = setUpSlice();
    const standing = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      locationId: "location-2",
      row: 0,
      col: 0,
    });
    const moved = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      locationId: "location-1",
      row: 3,
      col: 4,
    });
    mockedGetPartyToken.mockResolvedValue(standing);
    mockedMoveToken.mockResolvedValue(moved);

    const result = await slice.placePartyToken(
      "campaign-1",
      "location-1",
      3,
      4
    );

    expect(result).toBe(moved);
    expect(mockedGetPartyToken).toHaveBeenCalledWith({
      campaignId: "campaign-1",
    });
    expect(mockedMoveToken).toHaveBeenCalledWith({
      tokenId: "party-1",
      row: 3,
      col: 4,
      locationId: "location-1",
    });
    expect(mockedPlaceToken).not.toHaveBeenCalled();
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]?.[
        "party-1"
      ]
    ).toBe(moved);
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-2"]?.[
        "party-1"
      ]
    ).toBeUndefined();
  });

  it("assigns the party token holder and then takes it back, keeping the rows the API returned", async () => {
    const { draft, slice } = setUpSlice();
    const standing = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      row: 1,
      col: 2,
    });
    const held = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      holderId: "player-1",
      row: 1,
      col: 2,
    });
    const unheld = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      row: 1,
      col: 2,
    });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "party-1": standing } },
    };
    mockedAssignPartyTokenHolder
      .mockResolvedValueOnce(held)
      .mockResolvedValueOnce(unheld);

    const assigned = await slice.assignPartyTokenHolder(
      "campaign-1",
      "party-1",
      "player-1"
    );

    expect(assigned).toBe(held);
    expect(mockedAssignPartyTokenHolder).toHaveBeenCalledWith({
      tokenId: "party-1",
      holderId: "player-1",
    });
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]?.[
        "party-1"
      ]
    ).toBe(held);

    const takenBack = await slice.assignPartyTokenHolder(
      "campaign-1",
      "party-1"
    );

    expect(takenBack).toBe(unheld);
    expect(mockedAssignPartyTokenHolder).toHaveBeenCalledWith({
      tokenId: "party-1",
    });
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]?.[
        "party-1"
      ]
    ).toBe(unheld);
  });

  it("moves a token to another cell and keeps the row the API returned", async () => {
    const { draft, slice } = setUpSlice();
    const placed = token();
    const moved = token({ row: 4, col: 5 });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "token-1": placed } },
    };
    mockedMoveToken.mockResolvedValue(moved);

    const result = await slice.moveToken(
      "campaign-1",
      "location-1",
      "token-1",
      4,
      5
    );

    expect(result).toBe(moved);
    expect(mockedMoveToken).toHaveBeenCalledWith({
      tokenId: "token-1",
      row: 4,
      col: 5,
    });
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]?.[
        "token-1"
      ]
    ).toBe(moved);
  });

  it("keeps the token on its cell when the move fails", async () => {
    const { draft, slice } = setUpSlice();
    const placed = token();
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "token-1": placed } },
    };
    mockedMoveToken.mockRejectedValue(new Error("denied"));

    await expect(
      slice.moveToken("campaign-1", "location-1", "token-1", 4, 5)
    ).rejects.toThrow("denied");
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]?.[
        "token-1"
      ]
    ).toBe(placed);
  });

  it("removes a token from the slice after the API removes it", async () => {
    const { draft, slice } = setUpSlice();
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "token-1": token() } },
    };
    mockedRemoveToken.mockResolvedValue(undefined);

    await slice.removeToken("campaign-1", "location-1", "token-1");

    expect(mockedRemoveToken).toHaveBeenCalledWith({ tokenId: "token-1" });
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]
    ).toEqual({});
  });

  it("keeps the placed token when removal fails", async () => {
    const { draft, slice } = setUpSlice();
    const placed = token();
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "token-1": placed } },
    };
    mockedRemoveToken.mockRejectedValue(new Error("denied"));

    await expect(
      slice.removeToken("campaign-1", "location-1", "token-1")
    ).rejects.toThrow("denied");
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]?.[
        "token-1"
      ]
    ).toBe(placed);
  });

  it("replaces a location's tokens as live rows arrive, and stops on unsubscribe", () => {
    const { draft, slice } = setUpSlice();
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "token-1": token() } },
    };
    let onTokens: ((tokens: Token[]) => void) | undefined;
    let unsubscribed = false;
    mockedListenToTokens.mockImplementation(
      (_campaignId, _locationId, onRows) => {
        onTokens = onRows;
        return () => {
          unsubscribed = true;
        };
      }
    );

    const unsubscribe = slice.subscribeToTokens("campaign-1", "location-1");

    expect(mockedListenToTokens).toHaveBeenCalledWith(
      "campaign-1",
      "location-1",
      expect.any(Function),
      expect.any(Function),
      false
    );
    const moved = token({ row: 4, col: 5 });
    onTokens?.([moved]);
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]
    ).toEqual({ "token-1": moved });

    // An empty live snapshot empties the location: this is how a player
    // drops tokens when the location or NPC stops being shared, or
    // their campaign membership ends.
    onTokens?.([]);
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]
    ).toEqual({});

    unsubscribe();
    expect(unsubscribed).toBe(true);
  });
});
