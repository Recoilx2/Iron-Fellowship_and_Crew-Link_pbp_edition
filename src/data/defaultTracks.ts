import {
  getCurrentRuleset,
  settingFor,
  type RulesetSettingsSource,
} from "config/rulesetSettings";

/** Ironsworn's momentum track, kept as a named export for legacy callers. */
export const momentumTrack = {
  min: -6,
  max: 10,
  startingValue: 2,
};

/** The momentum track of the given ruleset (Ironsworn math by default). */
export function getActiveMomentumTrack(
  ruleset: RulesetSettingsSource | undefined = getCurrentRuleset(),
) {
  const { min, max, startingValue } = settingFor(ruleset, "momentumBurn");
  return { min, max, startingValue };
}
