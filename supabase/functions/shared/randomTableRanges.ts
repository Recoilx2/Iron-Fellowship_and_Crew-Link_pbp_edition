/**
 * The pure range check for a random table (#366, spec #250): a table is
 * named rows of a roll range (low, high) and result text over a die, and
 * its ranges must cover every face of the die exactly once. A table with
 * no die size set rolls a d100 (#483). This file depends on nothing and
 * checks nothing else, so the browser (API modules, cards, edit form)
 * and the builder server share the one check; the database does not
 * check ranges (#483).
 */

/** One row of a random table: the roll range and its result text. */
export interface RandomTableRow {
  low: number;
  high: number;
  result: string;
}

/**
 * Reads the stored rows of a random table (the `rows` JSON column), or
 * null when the value is not an array of well-shaped rows. The one shape
 * guard for both sides: the browser's table modules and the edge
 * functions read the same column through it, so a misshapen row is
 * refused the same way everywhere (rule: no copied guards, #404 review).
 */
export function readRandomTableRows(value: unknown): RandomTableRow[] | null {
  if (!Array.isArray(value)) return null;
  const rows: RandomTableRow[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") return null;
    const { low, high, result } = item as Record<string, unknown>;
    if (typeof low !== "number" || typeof high !== "number" || typeof result !== "string") {
      return null;
    }
    rows.push({ low, high, result });
  }
  return rows;
}

/**
 * True when the value is an array of random table rows, each a low
 * and a high number and a result text: the shape `checkRanges` reads,
 * guarded once for the builder's proposal check and the browser's
 * stored rows.
 */
export function isRandomTableRows(value: unknown): value is RandomTableRow[] {
  return readRandomTableRows(value) !== null;
}

/** What the range check reads off a random table. */
export interface RandomTableRangesTable {
  /** The die's size, or null/undefined for the default d100. */
  dieSize?: number | null;
  /** The table's rows, in the order they are stored. */
  rows: readonly RandomTableRow[];
}

/** The range check's verdict: sound, or the first problem named. */
export type RandomTableRangeCheck =
  | { ok: true }
  | { problem: string };

function rangeText(row: RandomTableRow): string {
  return row.low === row.high ? `${row.low}` : `${row.low}-${row.high}`;
}

/**
 * Confirms a random table's ranges cover 1 to its die size (a d100 when
 * the table sets no die size) without gaps or overlaps. The first
 * problem found is named; a sound table answers `{ ok: true }`.
 */
export function checkRanges(
  table: RandomTableRangesTable
): RandomTableRangeCheck {
  const dieSize = table.dieSize ?? 100;
  if (!Number.isInteger(dieSize) || dieSize < 1) {
    return {
      problem: `Die size ${table.dieSize} is not a positive whole number.`,
    };
  }
  for (const row of table.rows) {
    if (!Number.isInteger(row.low) || !Number.isInteger(row.high)) {
      return {
        problem: `Range ${row.low}-${row.high} is not a whole-number range.`,
      };
    }
    if (row.low > row.high) {
      return {
        problem: `Range ${rangeText(row)} starts after it ends.`,
      };
    }
    if (row.low < 1) {
      return {
        problem: `Range ${rangeText(row)} starts before 1.`,
      };
    }
    if (row.high > dieSize) {
      return {
        problem: `Range ${rangeText(row)} runs past the die size ${dieSize}.`,
      };
    }
  }
  const rows = [...table.rows].sort(
    (a, b) => a.low - b.low || a.high - b.high
  );
  let expected = 1;
  for (const row of rows) {
    if (row.low > expected) {
      return {
        problem:
          expected === row.low - 1
            ? `Gap in ranges: no row covers ${expected}.`
            : `Gap in ranges: no row covers ${expected}-${row.low - 1}.`,
      };
    }
    if (row.low < expected) {
      return {
        problem: `Overlap in ranges: range ${rangeText(row)} overlaps the ranges before it.`,
      };
    }
    expected = row.high + 1;
  }
  if (expected <= dieSize) {
    return {
      problem:
        expected === dieSize
          ? `Gap in ranges: no row covers ${expected}.`
          : `Gap in ranges: no row covers ${expected}-${dieSize}.`,
    };
  }
  return { ok: true };
}
