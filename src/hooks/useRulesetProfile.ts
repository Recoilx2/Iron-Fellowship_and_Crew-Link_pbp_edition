import { useMemo } from "react";
import { profileFor } from "config/rulesetProfile";
import { useStore } from "stores/store";

/** Used before start-up has loaded a ruleset; replaced on the first render after. */
const NO_RULESET_PROFILE = profileFor({ _id: "", title: "" });

/** The profile of the ruleset the store currently has loaded. */
export function useRulesetProfile() {
  const ruleset = useStore((store) => store.rules.baseRuleset);

  return useMemo(
    () => (ruleset ? profileFor(ruleset) : NO_RULESET_PROFILE),
    [ruleset],
  );
}
