import { describe, expect, it } from "vitest";

import {
  advanceJourneyCounter,
  hexStepsBetween,
} from "functions/journeyCounter";

// Seam under test: the journey counter's pure functions (#341). Hex
// steps follow the location maps' layout — odd rows sit half a hex to
// the right and hold one fewer column (`getColumnCountForRow`) — and
// the counter adds a move's steps, signals a prompt and resets when
// the total reaches the setting's N. The database function mirrors
// the counter; the live test covers it.
describe("hex steps", () => {
  it("counts a move onto the same cell as no steps", () => {
    expect(hexStepsBetween({ row: 2, col: 2 }, { row: 2, col: 2 })).toBe(0);
  });

  it("counts every neighbour of an even-row cell as one step", () => {
    const from = { row: 2, col: 2 };
    for (const to of [
      { row: 2, col: 3 },
      { row: 2, col: 1 },
      { row: 3, col: 2 },
      { row: 3, col: 1 },
      { row: 1, col: 2 },
      { row: 1, col: 1 },
    ]) {
      expect(hexStepsBetween(from, to), JSON.stringify(to)).toBe(1);
    }
  });

  it("counts every neighbour of an odd-row cell as one step", () => {
    const from = { row: 3, col: 2 };
    for (const to of [
      { row: 3, col: 3 },
      { row: 3, col: 1 },
      { row: 4, col: 2 },
      { row: 4, col: 3 },
      { row: 2, col: 2 },
      { row: 2, col: 3 },
    ]) {
      expect(hexStepsBetween(from, to), JSON.stringify(to)).toBe(1);
    }
  });

  it("counts steps along a row and down a column", () => {
    expect(hexStepsBetween({ row: 2, col: 2 }, { row: 2, col: 6 })).toBe(4);
    expect(hexStepsBetween({ row: 0, col: 2 }, { row: 4, col: 2 })).toBe(4);
    expect(hexStepsBetween({ row: 4, col: 2 }, { row: 0, col: 2 })).toBe(4);
  });

  it("counts steps along a diagonal", () => {
    // (0,0) -> (1,0) -> (2,0) -> (3,0): three neighbour steps down
    // the offset rows.
    expect(hexStepsBetween({ row: 0, col: 0 }, { row: 3, col: 0 })).toBe(3);
    // (0,0) -> (1,0) -> (2,1).
    expect(hexStepsBetween({ row: 0, col: 0 }, { row: 2, col: 1 })).toBe(2);
  });
});

describe("journey counter", () => {
  const setting = { hexes: 3, moveId: "move:classic/adventure/reach_your_destination" };

  it("adds steps and signals a prompt at N, resetting to zero", () => {
    expect(advanceJourneyCounter(0, 1, setting)).toEqual({
      counter: 1,
      promptNow: false,
    });
    expect(advanceJourneyCounter(1, 1, setting)).toEqual({
      counter: 2,
      promptNow: false,
    });
    expect(advanceJourneyCounter(2, 1, setting)).toEqual({
      counter: 0,
      promptNow: true,
    });
  });

  it("resets to zero when a move overshoots N", () => {
    expect(advanceJourneyCounter(2, 2, setting)).toEqual({
      counter: 0,
      promptNow: true,
    });
    expect(advanceJourneyCounter(0, 5, setting)).toEqual({
      counter: 0,
      promptNow: true,
    });
  });

  it("does nothing when the setting is off", () => {
    expect(advanceJourneyCounter(2, 3, null)).toEqual({
      counter: 2,
      promptNow: false,
    });
    expect(advanceJourneyCounter(2, 3, undefined)).toEqual({
      counter: 2,
      promptNow: false,
    });
  });

  it("does nothing for a move of no steps", () => {
    expect(advanceJourneyCounter(2, 0, setting)).toEqual({
      counter: 2,
      promptNow: false,
    });
  });
});
