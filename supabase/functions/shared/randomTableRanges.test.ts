/**
 * Unit tests for the random table range check (#366).
 *
 * Seam: `checkRanges` over invented tables — the table in, `{ ok: true }`
 * or `{ problem }` naming the first range problem out. What this catches:
 * a full d100 and a full d6 accepted, a table with no die size checked
 * against a d100, and a gap, an overlap and a range past the die size
 * each named. What it misses: anything about storing or rolling tables.
 */
import { describe, expect, it } from "vitest";

import { checkRanges } from "./randomTableRanges";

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
