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
export const MENACE_TICKS_PER_BOX = 4;

/** The track's boxes: ten, as the app draws every progress track. */
export const MENACE_BOXES = MENACE_TRACK_TICKS / MENACE_TICKS_PER_BOX;

/**
 * The ticks one mark adds for a threat of the given rank. A rank nobody
 * knows has no amount and is refused rather than guessed at.
 */
export function menaceTicksForRank(rank: ThreatRank): number {
  switch (rank) {
    case "troublesome":
      return 12;
    case "dangerous":
      return 8;
    case "formidable":
      return 4;
    case "extreme":
      return 2;
    case "epic":
      return 1;
    default:
      throw new Error(`unknown threat rank: ${String(rank)}`);
  }
}

/**
 * How many of the track's ten boxes are filled at the given ticks: one
 * box per four ticks, never fewer than none or more than all ten.
 */
export function filledBoxes(ticks: number): number {
  if (Number.isNaN(ticks)) return 0;
  const boxes = Math.floor(ticks / MENACE_TICKS_PER_BOX);
  if (boxes < 0) return 0;
  if (boxes > MENACE_BOXES) {
    return MENACE_BOXES;
  }
  return boxes;
}

/**
 * The ticks a starting menace of the given boxes is stored as (#840):
 * a whole number of the track's boxes, from none to all ten. The
 * threat form asks for a starting menace in boxes and saves ticks, so
 * a box is added at a time; a count off the track is clamped to it,
 * as `filledBoxes` clamps ticks.
 */
export function ticksForBoxes(boxes: number): number {
  if (Number.isNaN(boxes)) return 0;
  const whole = Math.floor(boxes);
  if (whole < 0) return 0;
  if (whole > MENACE_BOXES) return MENACE_TRACK_TICKS;
  return whole * MENACE_TICKS_PER_BOX;
}
