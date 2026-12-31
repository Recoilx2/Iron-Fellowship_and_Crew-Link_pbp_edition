/**
 * The menace amounts for a threat (#818, spec #708): how many ticks one
 * marked step adds, by the threat's rank, on a forty-tick track of ten
 * boxes. This pure module is shared by the browser and the server
 * functions, and the database helper `private.menace_ticks_for_rank`
 * carries the same amounts for `mark_threat_menace` (the node migration
 * test pins the two together).
 */

/** A threat's rank, as stored on the threat row. */
export type ThreatRank =
  | "troublesome"
  | "dangerous"
  | "formidable"
  | "extreme"
  | "epic";

/** The menace track runs to forty ticks: ten boxes of four. */
export const MENACE_TRACK_TICKS = 40;

/** Ticks in one filled box of the track. */
const MENACE_TICKS_PER_BOX = 4;

/** How many ticks one mark adds, per rank. */
const MENACE_TICKS_BY_RANK: Record<ThreatRank, number> = {
  troublesome: 12,
  dangerous: 8,
  formidable: 4,
  extreme: 2,
  epic: 1,
};

/**
 * The ticks one mark adds for a threat of the given rank. A rank nobody
 * knows has no amount and is refused rather than guessed at.
 */
export function menaceTicksForRank(rank: ThreatRank): number {
  const ticks = MENACE_TICKS_BY_RANK[rank];
  if (ticks === undefined) {
    throw new Error(`unknown threat rank: ${String(rank)}`);
  }
  return ticks;
}

/**
 * How many of the track's ten boxes are filled at the given ticks: one
 * box per four ticks, never fewer than none or more than all ten.
 */
export function filledBoxes(ticks: number): number {
  const boxes = Math.floor(ticks / MENACE_TICKS_PER_BOX);
  if (boxes < 0) return 0;
  if (boxes > MENACE_TRACK_TICKS / MENACE_TICKS_PER_BOX) {
    return MENACE_TRACK_TICKS / MENACE_TICKS_PER_BOX;
  }
  return boxes;
}
