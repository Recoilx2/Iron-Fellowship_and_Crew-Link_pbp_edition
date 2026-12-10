import {
  getCurrentRuleset,
  settingFor,
  type RulesetSettingsSource,
} from "config/rulesetSettings";

/** The momentum track of the given ruleset (Ironsworn math by default). */
export function getActiveMomentumTrack(
  ruleset: RulesetSettingsSource | undefined = getCurrentRuleset(),
) {
  const { min, max, startingValue } = settingFor(ruleset, "momentumBurn");
  return { min, max, startingValue };
}
