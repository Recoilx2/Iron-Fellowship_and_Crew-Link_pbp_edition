import {
  getCurrentRuleset,
  settingFor,
  type RulesetSettingsSource,
} from "config/rulesetSettings";
import { ROLL_RESULT, ROLL_TYPE, type Roll, type StatRoll } from "types/DieRolls.type";

function beats(challenge: number, momentum: number, liftOnTie: boolean) {
  return liftOnTie ? momentum >= challenge : momentum > challenge;
}

/**
 * The momentum-burn rule shared by the character sheet and chat (ticket
 * #125). A burn replaces the action total with the character's momentum:
 * a miss lifts when momentum beats either challenge die, a weak hit lifts
 * only when it beats both, and a hit never needs burning. An already-burned
 * roll burns never again. The sheet's NormalRollActions and chat's composer
 * and posted-roll burn use this one rule, so the same dice burn the same
 * way everywhere.
 *
 * The current ruleset's settings are read by default; a ruleset can disable
 * burning or let momentum lift a tie without changing the two shipped games.
 */
export function isMomentumBurnUseful(
  roll: Roll,
  momentum: number,
  ruleset: RulesetSettingsSource | undefined = getCurrentRuleset(),
): boolean {
  const { enabled, liftOnTie } = settingFor(ruleset, "momentumBurn");
  if (!enabled || roll.type !== ROLL_TYPE.STAT || roll.momentumBurned !== undefined) {
    return false;
  }
  if (
    roll.result === ROLL_RESULT.MISS &&
    (beats(roll.challenge1, momentum, liftOnTie) ||
      beats(roll.challenge2, momentum, liftOnTie))
  ) {
    return true;
  }
  if (
    roll.result === ROLL_RESULT.WEAK_HIT &&
    beats(roll.challenge1, momentum, liftOnTie) &&
    beats(roll.challenge2, momentum, liftOnTie)
  ) {
    return true;
  }
  return false;
}

/**
 * The outcome a burn earns: momentum beats both challenge dice for a hit,
 * either one for a weak hit, else the miss stands. Callers check
 * `isMomentumBurnUseful` first; this keeps the sheet's existing burn math
 * in one place for chat to reuse.
 */
export function burnMomentumResult(
  roll: StatRoll,
  momentum: number,
  ruleset: RulesetSettingsSource | undefined = getCurrentRuleset(),
): ROLL_RESULT {
  const liftOnTie = settingFor(ruleset, "momentumBurn").liftOnTie;
  if (beats(roll.challenge1, momentum, liftOnTie) && beats(roll.challenge2, momentum, liftOnTie)) {
    return ROLL_RESULT.HIT;
  }
  if (beats(roll.challenge1, momentum, liftOnTie) || beats(roll.challenge2, momentum, liftOnTie)) {
    return ROLL_RESULT.WEAK_HIT;
  }
  return ROLL_RESULT.MISS;
}
