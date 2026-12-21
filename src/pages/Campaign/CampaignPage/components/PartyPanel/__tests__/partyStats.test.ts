import { describe, expect, it } from "vitest";

import type { CharacterDocument } from "api-calls/character/_character.type";
import {
  getActivePartyCharacters,
  getHighestStatHolders,
  getPartyStatColumns,
} from "../partyStats";

// Seam under test: the party panel's pure rules (#345) -- which characters
// are in the party (active only), which columns it shows (the rules
// store's stats), and who holds the highest value in each stat, ties
// included. The panel component renders exactly what these return.

function character(
  overrides: Partial<CharacterDocument> & { uid: string }
): CharacterDocument {
  return {
    name: overrides.uid,
    stats: {},
    momentum: 0,
    isActive: true,
    ...overrides,
  };
}

describe("getHighestStatHolders", () => {
  const alda = { id: "alda", name: "Alda", stats: { edge: 3, heart: 2 } };
  const borin = { id: "borin", name: "Borin", stats: { edge: 2, heart: 2 } };

  it("holds the highest value for a single winner", () => {
    const holders = getHighestStatHolders([alda, borin], ["edge", "heart"]);
    expect(holders.get("edge")).toEqual(new Set(["alda"]));
  });

  it("holds every tied character at the highest value", () => {
    const holders = getHighestStatHolders([alda, borin], ["edge", "heart"]);
    expect(holders.get("heart")).toEqual(new Set(["alda", "borin"]));
  });

  it("marks no holders for an empty party", () => {
    const holders = getHighestStatHolders([], ["edge", "heart"]);
    expect(holders.get("edge")).toEqual(new Set());
    expect(holders.get("heart")).toEqual(new Set());
  });

  it("reads a missing stat as 0, so an all-missing stat ties at 0", () => {
    const holders = getHighestStatHolders(
      [
        { id: "alda", name: "Alda", stats: {} },
        { id: "borin", name: "Borin", stats: { edge: 0 } },
      ],
      ["edge"]
    );
    expect(holders.get("edge")).toEqual(new Set(["alda", "borin"]));
  });
});

describe("getPartyStatColumns", () => {
  it("follows the stats in the rules store, in store order", () => {
    expect(
      getPartyStatColumns({
        grit: { label: "Grit" },
        luck: { label: "Luck" },
      })
    ).toEqual([
      { key: "grit", label: "Grit" },
      { key: "luck", label: "Luck" },
    ]);
  });

  it("shows no columns before the rules load", () => {
    expect(getPartyStatColumns(undefined)).toEqual([]);
    expect(getPartyStatColumns({})).toEqual([]);
  });
});

describe("getActivePartyCharacters", () => {
  it("lists active characters by name and leaves retired ones out", () => {
    const party = getActivePartyCharacters({
      borin: character({
        uid: "player-2",
        name: "Borin",
        stats: { edge: 2 },
      }),
      retired: character({
        uid: "player-1",
        name: "Old Alda",
        isActive: false,
        stats: { edge: 5 },
      }),
      alda: character({
        uid: "player-1",
        name: "Alda",
        stats: { edge: 3 },
      }),
    });

    expect(party).toEqual([
      { id: "alda", name: "Alda", stats: { edge: 3 } },
      { id: "borin", name: "Borin", stats: { edge: 2 } },
    ]);
  });
});
