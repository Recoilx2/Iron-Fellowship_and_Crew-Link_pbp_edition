/**
 * Unit tests for the random table range check (#366) and the shared row
 * guard (#404).
 *
 * Seam: `checkRanges` over invented tables — the table in, `{ ok: true }`
 * or `{ problem }` naming the first range problem out; `readRandomTableRows`
 * and `isRandomTableRows` over invented stored `rows` values — the rows out,
 * or null/false when misshapen. What this catches: a full d100 and a full d6
 * accepted, a table with no die size checked against a d100, and a gap, an
 * overlap and a range past the die size each named; well-shaped rows read,
 * the shape guard accepts them, and non-array or misshapen rows are refused.
 * What it misses: anything about storing or rolling tables.
 */
import { describe, expect, it } from "vitest";

import {
  checkRanges,
  isRandomTableRows,
  readRandomTableRows,
} from "./randomTableRanges";

describe("checkRanges", () => {
  it("accepts a full d100 table", () => {
    expect(
      checkRanges({
        rows: [
          { low: 1, high: 50, result: "First half" },
          { low: 51, high: 100, result: "Second half" },
        ],
      })
    ).toEqual({ ok: true });
  });

  it("accepts a full d6 table with its own die size", () => {
    expect(
      checkRanges({
        dieSize: 6,
        rows: [
          { low: 1, high: 2, result: "Low" },
          { low: 3, high: 6, result: "High" },
        ],
      })
    ).toEqual({ ok: true });
  });

  it("checks a table with no die size set against a d100", () => {
    expect(
      checkRanges({
        dieSize: null,
        rows: [{ low: 1, high: 100, result: "Everything" }],
      })
    ).toEqual({ ok: true });
  });

  it("names a gap in the ranges", () => {
    const result = checkRanges({
      dieSize: 6,
      rows: [
        { low: 1, high: 2, result: "Low" },
        { low: 4, high: 6, result: "High" },
      ],
    });
    expect("problem" in result).toBe(true);
    if ("problem" in result) {
      expect(result.problem).toMatch(/gap/i);
      expect(result.problem).toContain("3");
    }
  });

  it("names an overlap in the ranges", () => {
    const result = checkRanges({
      dieSize: 6,
      rows: [
        { low: 1, high: 3, result: "Low" },
        { low: 3, high: 6, result: "High" },
      ],
    });
    expect("problem" in result).toBe(true);
    if ("problem" in result) {
      expect(result.problem).toMatch(/overlap/i);
    }
  });

  it("names a range that runs past the die size", () => {
    const result = checkRanges({
      dieSize: 6,
      rows: [
        { low: 1, high: 6, result: "All" },
        { low: 7, high: 8, result: "Too far" },
      ],
    });
    expect("problem" in result).toBe(true);
    if ("problem" in result) {
      expect(result.problem).toMatch(/past/i);
      expect(result.problem).toContain("6");
    }
  });
});

describe("isRandomTableRows", () => {
  it("accepts rows of a low, a high and a result, and an empty list", () => {
    expect(
      isRandomTableRows([{ low: 1, high: 3, result: "Calm" }])
    ).toBe(true);
    expect(isRandomTableRows([])).toBe(true);
  });

  it("refuses a non-array and a row that is not a low, a high and a result", () => {
    expect(isRandomTableRows(undefined)).toBe(false);
    expect(isRandomTableRows({ low: 1, high: 3, result: "Calm" })).toBe(false);
    expect(isRandomTableRows([null])).toBe(false);
    expect(isRandomTableRows([[1, 3, "Calm"]])).toBe(false);
    expect(isRandomTableRows([{ low: "1", high: 3, result: "Calm" }])).toBe(
      false
    );
    expect(isRandomTableRows([{ low: 1, high: 3 }])).toBe(false);
    expect(isRandomTableRows([{ low: 1, high: 3, result: 4 }])).toBe(false);
  });
});

describe("readRandomTableRows", () => {
  it("reads well-shaped rows", () => {
    expect(
      readRandomTableRows([
        { low: 1, high: 2, result: "Low" },
        { low: 3, high: 6, result: "High" },
      ])
    ).toEqual([
      { low: 1, high: 2, result: "Low" },
      { low: 3, high: 6, result: "High" },
    ]);
  });

  it("refuses a value that is not an array of rows", () => {
    expect(readRandomTableRows(null)).toBeNull();
    expect(readRandomTableRows("rows")).toBeNull();
    expect(readRandomTableRows({ low: 1 })).toBeNull();
  });

  it("refuses a misshapen row", () => {
    expect(readRandomTableRows([{ low: "1", high: 6, result: "Bad" }])).toBeNull();
    expect(readRandomTableRows([{ low: 1, high: 6 }])).toBeNull();
    expect(readRandomTableRows([null])).toBeNull();
    expect(readRandomTableRows([])).toEqual([]);
  });
});
