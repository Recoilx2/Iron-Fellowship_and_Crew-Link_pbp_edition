import {
  getCurrentRuleset,
  settingFor,
  type RulesetSettingsSource,
} from "config/rulesetSettings";
import { profileFor } from "config/rulesetProfile";

/**
 * Ask-the-oracle odds for a ruleset. The shipped ids come from the
 * ruleset's profile; the ruleset's `oracleThresholds` setting overrides
 * any threshold. With no ruleset passed, the current ruleset's settings
 * are read; before one loads, the shipped Ironsworn ids stand in, as
 * they do for any unknown ruleset id.
 */
export function askTheOracleIdsFor(
  ruleset: RulesetSettingsSource | undefined = getCurrentRuleset(),
) {
  const source = ruleset ?? {};
  const packageId = source.package?._id ?? source.id ?? "";
  const shipped = profileFor({
    _id: packageId,
    title: source.package?.title ?? packageId,
  }).oracles.askTheOracle;
  return { ...shipped, ...settingFor(source, "oracleThresholds") };
}

/**
 * Ask-the-oracle odds for the ruleset loaded in the store: the shipped
 * ids come from its profile, and a replacement package can override any
 * threshold through its settings.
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
