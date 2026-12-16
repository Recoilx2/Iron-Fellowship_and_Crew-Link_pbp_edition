import {
  getCurrentRuleset,
  settingFor,
  type RulesetSettingsSource,
} from "config/rulesetSettings";
import { cappedActionTotal } from "functions/cappedActionTotal";
import { ROLL_RESULT } from "types/DieRolls.type";

/**
 * The app's action-roll scoring, worked out once here and reused by the
 * character-sheet roller (`useRoller`) and the chat composer (`chatRolls`):
 * an action die plus a modifier and adds, capped at ten, against two
 * challenge dice, with the negative-momentum rule cancelling the action die
 * when it matches a negative momentum. Dice come from the caller, so this
 * stays pure and both rollers pin the same outcomes.
 *
 * A ruleset can change the cap or turn off negative-momentum cancellation
 * through its settings; the argument defaults to the current ruleset's
 * settings, whose defaults are Ironsworn's.
 */
export interface StatScoreInput {
  action: number;
  modifier?: number;
  adds?: number;
  challenge1: number;
  challenge2: number;
  momentum?: number;
}

export interface StatScore {
  total: number;
  result: ROLL_RESULT;
  matchedNegativeMomentum: boolean;
}

export function scoreStatRoll(
  input: StatScoreInput,
  ruleset: RulesetSettingsSource | undefined = getCurrentRuleset(),
): StatScore {
  const { action, challenge1, challenge2 } = input;
  const momentumBurn = settingFor(ruleset, "momentumBurn");

  let matchedNegativeMomentum = false;
  if (
    momentumBurn.negativeMomentumCancels &&
    input.momentum !== undefined &&
    input.momentum < 0 &&
    Math.abs(input.momentum) === action
  ) {
    matchedNegativeMomentum = true;
  }

  const { total } = cappedActionTotal(
    {
      action,
      modifier: input.modifier,
      adds: input.adds,
      matchedNegativeMomentum,
    },
    ruleset,
  );

  let result: ROLL_RESULT = ROLL_RESULT.WEAK_HIT;
  if (total > challenge1 && total > challenge2) {
    result = ROLL_RESULT.HIT;
  } else if (total <= challenge1 && total <= challenge2) {
    result = ROLL_RESULT.MISS;
  }

  return { total, result, matchedNegativeMomentum };
}
