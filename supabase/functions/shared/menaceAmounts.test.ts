/**
 * Unit tests for the menace amounts (#818, spec #708).
 *
 * Seam: `menaceTicksForRank`, `MENACE_TRACK_TICKS` and `filledBoxes` over
 * the five ranks and boundary tick counts. What this catches: a wrong
 * per-rank amount, a track that is not forty ticks, and filled boxes
 * miscounted at 0, just under a box boundary, on it, and full. What it
 * misses: the database marking itself (the live test) and agreement with
 * the SQL helper (the node migration test).
 */
import { describe, expect, it } from "vitest";

import {
  MENACE_TRACK_TICKS,
  filledBoxes,
  menaceTicksForRank,
} from "./menaceAmounts";

describe("menaceTicksForRank", () => {
  it("adds the rank's amount for each of the five ranks", () => {
    expect(menaceTicksForRank("troublesome")).toBe(12);
    expect(menaceTicksForRank("dangerous")).toBe(8);
    expect(menaceTicksForRank("formidable")).toBe(4);
    expect(menaceTicksForRank("extreme")).toBe(2);
    expect(menaceTicksForRank("epic")).toBe(1);
  });

  it("refuses a rank nobody knows", () => {
    expect(() =>
      menaceTicksForRank("cosmic" as never)
    ).toThrow(/rank/i);
    expect(() =>
      menaceTicksForRank("toString" as never)
    ).toThrow(/rank/i);
  });
});

describe("the menace track", () => {
  it("runs to forty ticks", () => {
    expect(MENACE_TRACK_TICKS).toBe(40);
  });

  it("fills one box per four ticks: 0, 7, 8 and 40 ticks", () => {
    expect(filledBoxes(0)).toBe(0);
    expect(filledBoxes(7)).toBe(1);
    expect(filledBoxes(8)).toBe(2);
    expect(filledBoxes(40)).toBe(10);
  });

  it("never reports fewer than none or more than the ten boxes", () => {
    expect(filledBoxes(-3)).toBe(0);
    expect(filledBoxes(41)).toBe(10);
    expect(filledBoxes(Number.NaN)).toBe(0);
    expect(filledBoxes(Number.POSITIVE_INFINITY)).toBe(10);
  });
});
