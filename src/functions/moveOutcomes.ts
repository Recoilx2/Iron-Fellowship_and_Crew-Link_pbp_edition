import { Datasworn } from "@datasworn-community/core";
import { getRollResultLabel } from "components/features/charactersAndCampaigns/RollDisplay/getRollResultLabel";
import { isRecord } from "functions/isRecord";
import { ROLL_RESULT } from "types/DieRolls.type";

/**
 * A move's own text for each way its roll can go (Datasworn's
 * `MoveOutcomes`, spec #1389): the standalone description of a strong hit, a
 * weak hit and a miss, written to stand alone away from the rest of the
 * move. Datasworn's `MoveOutcomes` lists exactly those three; a ruleset that
 * has match text writes it inside the outcome's own text, so it shows with it.
 *
 * The labels come from the roll card's own wording, so a post's outcome text
 * is named exactly as the result above it.
 */
export type MoveOutcomeKey = "strong_hit" | "weak_hit" | "miss";

/** The outcome keys in the order a move lists them, strong hit first. */
export const MOVE_OUTCOME_KEYS: MoveOutcomeKey[] = [
  "strong_hit",
  "weak_hit",
  "miss",
];

export interface MoveOutcome {
  key: MoveOutcomeKey;
  /** The outcome's name, worded as the roll card words its result. */
  label: string;
  /** The outcome's text, as Markdown. */
  markdown: string;
}

const RESULT_BY_KEY: Record<MoveOutcomeKey, ROLL_RESULT> = {
  strong_hit: ROLL_RESULT.HIT,
  weak_hit: ROLL_RESULT.WEAK_HIT,
  miss: ROLL_RESULT.MISS,
};

function labelFor(key: MoveOutcomeKey): string {
  return getRollResultLabel(RESULT_BY_KEY[key]);
}

/**
 * A move's stored outcomes. Read defensively: a move that rolls nothing has
 * none, and stored content is not checked against the type.
 */
function outcomesOf(
  move: Datasworn.Move | undefined,
): Record<string, unknown> | undefined {
  const outcomes = move?.outcomes;
  return isRecord(outcomes) ? outcomes : undefined;
}

/**
 * One outcome's text, trimmed, or undefined when this move has none: a move
 * that rolls nothing has no outcomes at all, and a hand-written one starts
 * with empty texts.
 */
export function getMoveOutcomeText(
  move: Datasworn.Move | undefined,
  key: MoveOutcomeKey,
): string | undefined {
  const outcome = outcomesOf(move)?.[key];
  if (!isRecord(outcome)) {
    return undefined;
  }
  const text = typeof outcome.text === "string" ? outcome.text.trim() : "";
  return text.length > 0 ? text : undefined;
}

/** The outcome a scored roll matched. */
export function moveOutcomeKeyFor(result: ROLL_RESULT): MoveOutcomeKey {
  switch (result) {
    case ROLL_RESULT.HIT:
      return "strong_hit";
    case ROLL_RESULT.WEAK_HIT:
      return "weak_hit";
    case ROLL_RESULT.MISS:
      return "miss";
  }
}

function outcomeFor(
  move: Datasworn.Move | undefined,
  key: MoveOutcomeKey,
): MoveOutcome | undefined {
  const markdown = getMoveOutcomeText(move, key);
  return markdown ? { key, label: labelFor(key), markdown } : undefined;
}

/** Every outcome this move carries text for, in its own order. */
export function getMoveOutcomes(move: Datasworn.Move | undefined): MoveOutcome[] {
  return MOVE_OUTCOME_KEYS.map((key) => outcomeFor(move, key)).filter(
    (outcome): outcome is MoveOutcome => outcome !== undefined,
  );
}

/** The outcome a roll's result matched, when the move has text for it. */
export function getMatchedMoveOutcome(
  move: Datasworn.Move | undefined,
  result: ROLL_RESULT,
): MoveOutcome | undefined {
  return outcomeFor(move, moveOutcomeKeyFor(result));
}
