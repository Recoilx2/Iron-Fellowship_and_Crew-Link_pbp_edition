import { useMemo } from "react";
import { rulesetSourceFromRules, settingFor } from "config/rulesetSettings";
import type { AdvancementPath } from "config/rulesetSettings";
import { useStore } from "stores/store";

/** The loaded ruleset's advancement paths (#1389); none for most rulesets. */
export function useAdvancementPaths(): AdvancementPath[] {
  const loadedRulesetId = useStore((store) => store.rules.loadedRulesetId);
  const baseRuleset = useStore((store) => store.rules.baseRuleset);
  const rulesetSettings = useStore((store) => store.rules.rulesetSettings);
  return useMemo(
    () =>
      settingFor(
        rulesetSourceFromRules({ loadedRulesetId, baseRuleset, rulesetSettings }),
        "advancement",
      ),
    [loadedRulesetId, baseRuleset, rulesetSettings],
  );
}
