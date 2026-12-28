import { beforeEach, describe, expect, it, vi } from "vitest";

import { postJourneyPrompt } from "api-calls/chat/postJourneyPrompt";
import { JOURNEY_PROMPT_SIGNAL } from "functions/journeyCounter";
import { advanceJourneyCounter } from "api-calls/world/tokens/advanceJourneyCounter";
import { assignPartyTokenHolder } from "api-calls/world/tokens/assignPartyTokenHolder";
import { getPartyToken } from "api-calls/world/tokens/getPartyToken";
import { listenToTokens } from "api-calls/world/tokens/listenToTokens";
import { moveToken } from "api-calls/world/tokens/moveToken";
import { placeToken } from "api-calls/world/tokens/placeToken";
import { removeToken } from "api-calls/world/tokens/removeToken";
import { TokenKind, type Token } from "api-calls/world/tokens/_token.type";
import { registerCurrentRulesetReader } from "config/rulesetSettings";
import { createTokensSlice } from "stores/tokens/tokens.slice";
import { defaultTokensSlice } from "stores/tokens/tokens.slice.default";
import type {
  TokensSlice,
  TokensSliceData,
} from "stores/tokens/tokens.slice.type";

vi.mock("api-calls/chat/postJourneyPrompt");
vi.mock("api-calls/world/tokens/advanceJourneyCounter");
vi.mock("api-calls/world/tokens/assignPartyTokenHolder");
vi.mock("api-calls/world/tokens/getPartyToken");
vi.mock("api-calls/world/tokens/listenToTokens");
vi.mock("api-calls/world/tokens/moveToken");
vi.mock("api-calls/world/tokens/placeToken");
vi.mock("api-calls/world/tokens/removeToken");

const mockedPostJourneyPrompt = vi.mocked(postJourneyPrompt);
const mockedAdvanceJourneyCounter = vi.mocked(advanceJourneyCounter);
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
  const draft: {
    tokens: TokensSliceData;
    rules: { moveMaps: { moveMap: Record<string, { name: string }> } };
    auth?: { uid: string };
    campaigns?: {
      currentCampaign: { currentCampaign: { gmIds: string[] } };
    };
  } = {
    tokens: { ...defaultTokensSlice, tokensByCampaignLocation: {} },
    rules: { moveMaps: { moveMap: {} } },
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
    // No ruleset loaded: the journey prompt reads off unless a test
    // registers one below.
    registerCurrentRulesetReader(() => undefined);
    mockedAdvanceJourneyCounter.mockResolvedValue(null);
  });

  /** The current ruleset carries a journey prompt of every 3 hexes. */
  function journeyPromptOn() {
    registerCurrentRulesetReader(() => ({
      settings: {
        journeyPrompt: {
          hexes: 3,
          moveId: "move:classic/adventure/reach_your_destination",
        },
      },
    }));
  }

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

  it("refuses a party-token move without calling the API when the holder changed since this slice last saw it", async () => {
    const { draft, slice } = setUpSlice();
    draft.auth = { uid: "player-1" };
    const placed = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      holderId: "player-1",
    });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "party-1": placed } },
    };
    // This slice still shows player-1 as holder; the database (read
    // fresh) has handed the token to player-2.
    mockedGetPartyToken.mockResolvedValue(
      token({ ...placed, holderId: "player-2" })
    );
    mockedMoveToken.mockResolvedValue(token({ ...placed, row: 4, col: 5 }));

    await expect(
      slice.moveToken("campaign-1", "location-1", "party-1", 4, 5)
    ).rejects.toThrow("Party token holder changed.");
    expect(mockedMoveToken).not.toHaveBeenCalled();
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]?.[
        "party-1"
      ]
    ).toBe(placed);
  });

  it("moves the party token for a player the database still names as holder", async () => {
    const { draft, slice } = setUpSlice();
    draft.auth = { uid: "player-1" };
    const placed = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      holderId: "player-1",
    });
    const moved = token({ ...placed, row: 4, col: 5 });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "party-1": placed } },
    };
    mockedGetPartyToken.mockResolvedValue(placed);
    mockedMoveToken.mockResolvedValue(moved);

    const result = await slice.moveToken(
      "campaign-1",
      "location-1",
      "party-1",
      4,
      5
    );

    expect(result).toBe(moved);
    expect(mockedMoveToken).toHaveBeenCalledWith({
      tokenId: "party-1",
      row: 4,
      col: 5,
    });
  });

  it("lets a GM move the party token whatever the database holder is", async () => {
    const { draft, slice } = setUpSlice();
    draft.auth = { uid: "gm-1" };
    draft.campaigns = {
      currentCampaign: { currentCampaign: { gmIds: ["gm-1"] } },
    };
    const placed = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      holderId: "player-1",
    });
    const moved = token({ ...placed, row: 4, col: 5 });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "party-1": placed } },
    };
    mockedGetPartyToken.mockResolvedValue(
      token({ ...placed, holderId: "player-2" })
    );
    mockedMoveToken.mockResolvedValue(moved);

    const result = await slice.moveToken(
      "campaign-1",
      "location-1",
      "party-1",
      4,
      5
    );

    expect(result).toBe(moved);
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

  // The journey counter (#341) and its prompt (#346): only the mover's
  // client advances the counter, only for a party-token move within
  // one location, and only while the ruleset's journey prompt setting
  // is on; when the counter signals, that same client posts the
  // prompt once. The database calls are stubbed here.
  it("advances the journey counter by the hex steps when the party token moves within its location", async () => {
    journeyPromptOn();
    const { draft, slice } = setUpSlice();
    const placed = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      row: 2,
      col: 2,
    });
    const moved = token({ ...placed, row: 2, col: 4 });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "party-1": placed } },
    };
    mockedMoveToken.mockResolvedValue(moved);

    const result = await slice.moveToken(
      "campaign-1",
      "location-1",
      "party-1",
      2,
      4
    );

    expect(result).toBe(moved);
    expect(mockedAdvanceJourneyCounter).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      steps: 2,
      hexes: 3,
    });
  });

  it("advances the journey counter when placePartyToken moves the party token within its location", async () => {
    journeyPromptOn();
    const { draft, slice } = setUpSlice();
    const standing = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      row: 2,
      col: 2,
    });
    const moved = token({ ...standing, row: 3, col: 2 });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "party-1": standing } },
    };
    mockedMoveToken.mockResolvedValue(moved);

    await slice.placePartyToken("campaign-1", "location-1", 3, 2);

    expect(mockedAdvanceJourneyCounter).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      steps: 1,
      hexes: 3,
    });
  });

  it("advances nothing for character or NPC token moves", async () => {
    journeyPromptOn();
    const { draft, slice } = setUpSlice();
    const characterToken = token({ row: 2, col: 2 });
    const npcToken = token({
      id: "token-2",
      kind: TokenKind.Npc,
      npcId: "npc-1",
      characterId: undefined,
      row: 2,
      col: 3,
    });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": {
        "location-1": { "token-1": characterToken, "token-2": npcToken },
      },
    };
    mockedMoveToken
      .mockResolvedValueOnce(token({ row: 2, col: 5 }))
      .mockResolvedValueOnce(token({ ...npcToken, row: 2, col: 6 }));

    await slice.moveToken("campaign-1", "location-1", "token-1", 2, 5);
    await slice.moveToken("campaign-1", "location-1", "token-2", 2, 6);

    expect(mockedAdvanceJourneyCounter).not.toHaveBeenCalled();
  });

  it("advances nothing for placing the party token, removing it, or moving it to another location", async () => {
    journeyPromptOn();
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

    await slice.placePartyToken("campaign-1", "location-1", 1, 2);
    expect(mockedAdvanceJourneyCounter).not.toHaveBeenCalled();

    // Moving it to another location through placePartyToken adds
    // nothing either.
    const standingElsewhere = token({
      ...placed,
      locationId: "location-2",
      row: 0,
      col: 0,
    });
    const movedElsewhere = token({
      ...standingElsewhere,
      locationId: "location-1",
      row: 4,
      col: 4,
    });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-2": { "party-1": standingElsewhere } },
    };
    mockedMoveToken.mockResolvedValue(movedElsewhere);
    await slice.placePartyToken("campaign-1", "location-1", 4, 4);
    expect(mockedAdvanceJourneyCounter).not.toHaveBeenCalled();

    mockedRemoveToken.mockResolvedValue(undefined);
    await slice.removeToken("campaign-1", "location-1", "party-1");
    expect(mockedAdvanceJourneyCounter).not.toHaveBeenCalled();
  });

  it("advances nothing for a party token move while the journey prompt setting is off", async () => {
    const { draft, slice } = setUpSlice();
    const placed = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      row: 2,
      col: 2,
    });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "party-1": placed } },
    };
    mockedMoveToken.mockResolvedValue(token({ ...placed, row: 2, col: 6 }));

    await slice.moveToken("campaign-1", "location-1", "party-1", 2, 6);

    expect(mockedAdvanceJourneyCounter).not.toHaveBeenCalled();
  });

  it("still keeps the moved party token when advancing the journey counter fails", async () => {
    journeyPromptOn();
    const { draft, slice } = setUpSlice();
    const placed = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      row: 2,
      col: 2,
    });
    const moved = token({ ...placed, row: 2, col: 4 });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "party-1": placed } },
    };
    mockedMoveToken.mockResolvedValue(moved);
    mockedAdvanceJourneyCounter.mockRejectedValue(new Error("denied"));

    const result = await slice.moveToken(
      "campaign-1",
      "location-1",
      "party-1",
      2,
      4
    );

    expect(result).toBe(moved);
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]?.[
        "party-1"
      ]
    ).toBe(moved);
    expect(mockedPostJourneyPrompt).not.toHaveBeenCalled();
  });

  it("posts the journey prompt once when the counter signals, naming the move from the loaded ruleset", async () => {
    journeyPromptOn();
    const { draft, slice } = setUpSlice();
    draft.rules.moveMaps.moveMap = {
      "move:classic/adventure/reach_your_destination": {
        name: "Reach Your Destination",
      },
    };
    const placed = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      row: 2,
      col: 2,
    });
    const moved = token({ ...placed, row: 2, col: 5 });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "party-1": placed } },
    };
    mockedMoveToken.mockResolvedValue(moved);
    mockedAdvanceJourneyCounter.mockResolvedValue(JOURNEY_PROMPT_SIGNAL);
    mockedPostJourneyPrompt.mockResolvedValue("post-1");

    await slice.moveToken("campaign-1", "location-1", "party-1", 2, 5);

    expect(mockedPostJourneyPrompt).toHaveBeenCalledTimes(1);
    expect(mockedPostJourneyPrompt).toHaveBeenCalledWith({
      campaignId: "campaign-1",
      moveId: "move:classic/adventure/reach_your_destination",
      moveName: "Reach Your Destination",
    });
  });

  it("posts no journey prompt while the counter does not signal", async () => {
    journeyPromptOn();
    const { draft, slice } = setUpSlice();
    const placed = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      row: 2,
      col: 2,
    });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "party-1": placed } },
    };
    mockedMoveToken.mockResolvedValue(token({ ...placed, row: 2, col: 3 }));
    // The stubbed advance resolves null by default: no signal, no post.
    await slice.moveToken("campaign-1", "location-1", "party-1", 2, 3);

    expect(mockedPostJourneyPrompt).not.toHaveBeenCalled();
  });

  it("still keeps the moved party token when posting the journey prompt fails", async () => {
    journeyPromptOn();
    const { draft, slice } = setUpSlice();
    const placed = token({
      id: "party-1",
      kind: TokenKind.Party,
      characterId: undefined,
      row: 2,
      col: 2,
    });
    const moved = token({ ...placed, row: 2, col: 5 });
    draft.tokens.tokensByCampaignLocation = {
      "campaign-1": { "location-1": { "party-1": placed } },
    };
    mockedMoveToken.mockResolvedValue(moved);
    mockedAdvanceJourneyCounter.mockResolvedValue(JOURNEY_PROMPT_SIGNAL);
    mockedPostJourneyPrompt.mockRejectedValue(new Error("denied"));

    const result = await slice.moveToken(
      "campaign-1",
      "location-1",
      "party-1",
      2,
      5
    );

    expect(result).toBe(moved);
    expect(
      draft.tokens.tokensByCampaignLocation["campaign-1"]?.["location-1"]?.[
        "party-1"
      ]
    ).toBe(moved);
  });
});
