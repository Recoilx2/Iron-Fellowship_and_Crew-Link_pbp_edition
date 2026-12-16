import type { JourneyPromptSetting } from "config/rulesetSettings";

/** A cell on a location's hex map, by row and column. */
export interface HexCell {
  row: number;
  col: number;
}

/**
 * The signal the database's journey counter returns when a move takes
 * the campaign's counter to the setting's N (#341): the mover's client
 * posts the journey prompt (#346 sees this same signal).
 */
export const JOURNEY_PROMPT_SIGNAL = "prompt now" as const;

/**
 * A cell in cube coordinates, from the map's odd-row offset layout:
 * odd rows sit half a hex to the right (`LocationMap` offsets them,
 * and `getColumnCountForRow` makes them one column shorter), so a
 * row's shift is folded into the column before measuring.
 */
function toCube(cell: HexCell): { q: number; r: number; s: number } {
  const r = cell.row;
  const q = cell.col - (r - (((r % 2) + 2) % 2)) / 2;
  return { q, r, s: -q - r };
}

/**
 * Hex steps between two cells of a location map: neighbours are 1
 * apart, in every direction the offset layout touches.
 */
export function hexStepsBetween(from: HexCell, to: HexCell): number {
  const a = toCube(from);
  const b = toCube(to);
  return Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.s - b.s));
}

/**
 * The journey counter after one move (#341), as a pure function: add
 * the move's steps to the campaign's counter, and when the total
 * reaches the setting's `hexes`, signal the prompt and reset to 0.
 * With the setting off (or unset) nothing changes. The database
 * function `advance_journey_counter` applies the same arithmetic to
 * the stored counter in one statement; this is its specification.
 */
export function advanceJourneyCounter(
  counter: number,
  steps: number,
  journeyPrompt: JourneyPromptSetting | null | undefined
): { counter: number; promptNow: boolean } {
  if (!journeyPrompt || steps <= 0) {
    return { counter, promptNow: false };
  }
  if (counter + steps >= journeyPrompt.hexes) {
    return { counter: 0, promptNow: true };
  }
  return { counter: counter + steps, promptNow: false };
}
