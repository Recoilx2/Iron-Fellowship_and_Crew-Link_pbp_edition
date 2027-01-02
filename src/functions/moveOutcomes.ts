import { Datasworn } from "@datasworn-community/core";
import { getRollResultLabel } from "components/features/charactersAndCampaigns/RollDisplay/getRollResultLabel";
import { isRecord } from "functions/isRecord";
import { ROLL_RESULT } from "types/DieRolls.type";

/**
 * A move's own text for each way its roll can go (Datasworn's
 * `MoveOutcomes`, spec #1389): the standalone description of a strong hit, a
 * weak hit and a miss, written to stand alone away from the rest of the
 * move. Datasworn's types list those three; a ruleset may carry a `match`
 * description beside them, so it is read defensively and shown when the data
 * has it, rather than assumed away.
 *
 * The labels come from the roll card's own wording, so a post's outcome text
 * is named exactly as the result above it.
 */
export type MoveOutcomeKey = "strong_hit" | "weak_hit" | "miss" | "match";

/** The outcome keys in the order a move lists them, strong hit first. */
export const MOVE_OUTCOME_KEYS: MoveOutcomeKey[] = [
  "strong_hit",
  "weak_hit",
  "miss",
  "match",
];

export interface MoveOutcome {
  key: MoveOutcomeKey;
  /** The outcome's name, worded as the roll card words its result. */
  label: string;
  /** The outcome's text, as Markdown. */
  markdown: string;
}

const RESULT_BY_KEY: Partial<Record<MoveOutcomeKey, ROLL_RESULT>> = {
  strong_hit: ROLL_RESULT.HIT,
  weak_hit: ROLL_RESULT.WEAK_HIT,
  miss: ROLL_RESULT.MISS,
};

function labelFor(key: MoveOutcomeKey): string {
  if (key === "match") {
    return "Match";
  }
  const result = RESULT_BY_KEY[key];
  return result === undefined ? key : getRollResultLabel(result);
}

/** A move's stored outcomes, match text included when a ruleset carries it. */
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

/**
 * The outcome text a roll matched: the strong hit, weak hit or miss the
 * result scored, plus the move's match text when the roll's challenge dice
 * matched and the ruleset writes one.
 */
export function getMatchedMoveOutcomes(
  move: Datasworn.Move | undefined,
  result: ROLL_RESULT,
  isMatch = false,
): MoveOutcome[] {
  const matched = outcomeFor(move, moveOutcomeKeyFor(result));
  const match = isMatch ? outcomeFor(move, "match") : undefined;
  return [matched, match].filter(
    (outcome): outcome is MoveOutcome => outcome !== undefined,
  );
}
