import {
  getCurrentRuleset,
  settingFor,
  type RulesetSettingsSource,
} from "config/rulesetSettings";

/** The momentum track from the given ruleset's settings (Ironsworn math by default). */
export function getMomentumTrackFromSettings(
  ruleset: RulesetSettingsSource | undefined = getCurrentRuleset(),
) {
  const { min, max, startingValue } = settingFor(ruleset, "momentumBurn");
  return { min, max, startingValue };
}
