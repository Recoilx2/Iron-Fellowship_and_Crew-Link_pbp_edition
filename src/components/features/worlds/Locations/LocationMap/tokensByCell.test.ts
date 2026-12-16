/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";

import { TokenKind, type Token } from "api-calls/world/tokens/_token.type";
import { groupTokensByCell } from "./tokensByCell";

function token(overrides: Partial<Token> = {}): Token {
  return {
    id: "token-1",
    campaignId: "campaign-1",
    locationId: "location-1",
    kind: TokenKind.Character,
    characterId: "character-1",
    row: 0,
    col: 0,
    createdDate: new Date("2026-12-15T00:00:00Z"),
    updatedDate: new Date("2026-12-15T00:00:00Z"),
    ...overrides,
  };
}

// Seam under test: which tokens a map draws, and under which character
// names. The browser spec covers drawing on a real map; here the resize
// rule (a token on a removed cell is not drawn) is pinned directly.
describe("groupTokensByCell", () => {
  it("groups tokens by cell with their character's name", () => {
    const grouped = groupTokensByCell(
      [
        token({ id: "a", row: 1, col: 2 }),
        token({ id: "b", characterId: "character-2", row: 1, col: 2 }),
        token({ id: "c", characterId: "character-2", row: 0, col: 0 }),
      ],
      { "character-1": "Alda", "character-2": "Borin" },
      3,
      4
    );

    expect(grouped.get("1-2")).toEqual([
      { tokenId: "a", name: "Alda" },
      { tokenId: "b", name: "Borin" },
    ]);
    expect(grouped.get("0-0")).toEqual([{ tokenId: "c", name: "Borin" }]);
  });

  it("groups an NPC token under its NPC's name", () => {
    const grouped = groupTokensByCell(
      [
        token({
          kind: TokenKind.Npc,
          npcId: "npc-1",
          characterId: undefined,
        }),
      ],
      { "npc-1": "Mira the Ferryman" },
      3,
      4
    );

    expect(grouped.get("0-0")).toEqual([
      { tokenId: "token-1", name: "Mira the Ferryman" },
    ]);
  });

  it("names a party token Party, with no character or NPC behind it", () => {
    const grouped = groupTokensByCell(
      [
        token({
          kind: TokenKind.Party,
          characterId: undefined,
        }),
      ],
      {},
      3,
      4
    );

    expect(grouped.get("0-0")).toEqual([
      { tokenId: "token-1", name: "Party" },
    ]);
  });

  it("names a held party token with its holder's name, and a holder with no known name stays plain Party", () => {
    const grouped = groupTokensByCell(
      [
        token({
          kind: TokenKind.Party,
          characterId: undefined,
          holderId: "player-2",
        }),
      ],
      { "player-2": "Rae the Second" },
      3,
      4
    );

    expect(grouped.get("0-0")).toEqual([
      { tokenId: "token-1", name: "Party (Rae the Second)" },
    ]);

    const unheld = groupTokensByCell(
      [
        token({
          kind: TokenKind.Party,
          characterId: undefined,
          // A holder who is no longer a campaign member is unassigned:
          // the caller passes no name for them, so no holder is shown.
          holderId: "former-member",
        }),
      ],
      {},
      3,
      4
    );

    expect(unheld.get("0-0")).toEqual([
      { tokenId: "token-1", name: "Party" },
    ]);
  });

  it("does not draw a token on a cell a resize removed", () => {
    const grouped = groupTokensByCell(
      [
        token({ id: "kept", row: 1, col: 2 }),
        // Row 1 is an odd (short) row: with 4 columns it holds 0-2.
        token({ id: "short-row", row: 1, col: 3 }),
        token({ id: "past-rows", row: 3, col: 0 }),
        token({ id: "negative", row: -1, col: 0 }),
      ],
      { "character-1": "Alda" },
      3,
      4
    );

    expect([...grouped.values()].flat().map((entry) => entry.tokenId)).toEqual(
      ["kept"]
    );
  });

  it("falls back to a generic name when the character is unknown", () => {
    const grouped = groupTokensByCell(
      [token({ characterId: "missing" })],
      {},
      3,
      4
    );

    expect(grouped.get("0-0")).toEqual([{ tokenId: "token-1", name: "Token" }]);
  });
});
