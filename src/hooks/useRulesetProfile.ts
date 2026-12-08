import { useMemo } from "react";
import { profileFor } from "config/rulesetProfile";
import { useStore } from "stores/store";

/** Used before start-up has loaded a ruleset; replaced on the first render after. */
const NO_RULESET_PROFILE = profileFor({ _id: "", title: "" });

/** The home page and licensing text use the classic profile (decision #297). */
const CLASSIC_PROFILE = profileFor({ _id: "classic", title: "Ironsworn" });

/** The profile of the ruleset the store currently has loaded. */
export function useRulesetProfile() {
  const ruleset = useStore((store) => store.rules.baseRuleset);

  return useMemo(
    () => (ruleset ? profileFor(ruleset) : NO_RULESET_PROFILE),
    [ruleset],
  );
}

/** The fixed classic profile for pages with no play context (decision #297). */
export function useClassicRulesetProfile() {
  return CLASSIC_PROFILE;
}
