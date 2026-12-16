import {
  settingFor,
  type RulesetSettingsSource,
} from "config/rulesetSettings";

/** The dice a stat roll's action total is worked out from. */
export interface ActionTotalInput {
  action: number;
  modifier?: number;
  adds?: number;
  /** The action die was cancelled by matched negative momentum. */
  matchedNegativeMomentum?: boolean;
}

export interface CappedActionTotal {
  /** Action (or 0 when cancelled) plus modifier and adds, before the cap. */
  rawTotal: number;
  /** `rawTotal` capped at the ruleset's `actionTotalCap` setting. */
  total: number;
  /** The cap `total` was capped at: the ruleset's, or the default 10. */
  actionTotalCap: number;
}

/**
 * A stat roll's capped action total (#525), worked out once here for the
 * scorer (`scoreStatRoll`), the chat summary, the roll text and the roll
 * card: the action die -- zeroed when matched negative momentum cancelled
 * it -- plus modifier and adds, capped at the ruleset's `actionTotalCap`
 * setting (10 for the shipped games). Display sites that name the maximum
 * read `rawTotal` and `actionTotalCap` through `formatActionTotal`; sites
 * that score or summarise read `total`.
 */
export function cappedActionTotal(
  input: ActionTotalInput,
  ruleset?: RulesetSettingsSource,
): CappedActionTotal {
  const rawTotal =
    (input.matchedNegativeMomentum ? 0 : input.action) +
    (input.modifier ?? 0) +
    (input.adds ?? 0);
  const actionTotalCap = settingFor(ruleset, "actionTotalCap");
  return { rawTotal, total: Math.min(actionTotalCap, rawTotal), actionTotalCap };
}
