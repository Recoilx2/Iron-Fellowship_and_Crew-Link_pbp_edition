import {
  getCurrentRuleset,
  settingFor,
  type RulesetSettingsSource,
} from "config/rulesetSettings";
import { profileFor } from "config/rulesetProfile";
import { getActiveRulesetId } from "data/activeRuleset";

/**
 * Ask-the-oracle odds for a ruleset. The shipped ids come from the
 * ruleset's profile; the ruleset's `oracleThresholds` setting overrides
 * any threshold. With no ruleset passed, the current ruleset's settings
 * are read, falling back to the active ruleset id before one loads.
 */
export function askTheOracleIdsFor(
  ruleset: RulesetSettingsSource | undefined = getCurrentRuleset(),
) {
  const source = ruleset ?? { id: getActiveRulesetId() };
  const packageId = source.package?._id ?? source.id ?? getActiveRulesetId();
  const shipped = profileFor({
    _id: packageId,
    title: source.package?.title ?? packageId,
  }).oracles.askTheOracle;
  return { ...shipped, ...settingFor(source, "oracleThresholds") };
}

/**
 * Ask-the-oracle odds for the active ruleset. The shipped ids come from the
 * game-system config; a replacement package can override any threshold.
 */
export function useSystemOracles() {
  return { askTheOracle: askTheOracleIdsFor() };
}

export function useSystemOracle() {
  const { askTheOracle } = useSystemOracles();

  return (oracleKey: keyof typeof askTheOracle) => {
    return askTheOracle[oracleKey];
  };
}
