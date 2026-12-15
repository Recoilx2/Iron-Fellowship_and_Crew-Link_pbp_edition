import { useEffect } from "react";
import { useStore } from "stores/store";
import { useListenToHomebrewContent } from "stores/homebrew/useListenToHomebrewContent";
import { useListenToRulesetUpdates } from "hooks/useListenToRulesetUpdates";
import { logError } from "functions/errorReference";

/**
 * Keeps the rules store built from one play context's rules (#287): the
 * context's ruleset, loaded through the catalogue, with its expansions and
 * homebrew. A campaign page passes the campaign's ruleset and expansions;
 * a character sheet passes its character's (or, in a campaign, the
 * campaign's expansions). Changing the ruleset loads it, changing the
 * expansions resubscribes to their homebrew content; either rebuilds the
 * rules. With no ruleset recorded nothing loads, as before.
 *
 * The context also listens for its ruleset changing live (#290): the
 * ruleset's broadcast topic carries an id-only message on any update
 * (importing over it, later builder edits), and hearing it reloads the
 * ruleset through the catalogue and rebuilds — an open campaign picks up
 * the new rules with no reload, while a context on another ruleset hears
 * nothing.
 */
export function usePlayContextRules(
  rulesetId: string | undefined,
  expansionIds: string[] | undefined,
) {
  const setRuleset = useStore((store) => store.rules.setRuleset);

  useEffect(() => {
    if (rulesetId) {
      setRuleset(rulesetId).catch((e) =>
        logError("usePlayContextRules", e)
      );
    }
  }, [rulesetId, setRuleset]);

  useListenToRulesetUpdates(rulesetId, () => {
    if (rulesetId) {
      setRuleset(rulesetId).catch((e) =>
        logError("usePlayContextRules", e)
      );
    }
  });

  useListenToHomebrewContent(expansionIds ?? []);
}
