import { useEffect, useState } from "react";
import { useStore } from "stores/store";
import { logError } from "functions/errorReference";

/**
 * Loads a homebrew collection's ruleset into the rules store (#304).
 * The editor and its invitation page follow the collection they open,
 * not the last ruleset loaded: their sections read the store's base
 * ruleset for stats, meters and previews. The differs check skips the
 * reload when the store already has it; the failed id stops a failing
 * load retrying on every render, since a failed load clears the loaded
 * id and would always look different (the guard character creation
 * uses for its ruleset load).
 */
export function useHomebrewCollectionRuleset(
  collectionRulesetId: string | undefined,
) {
  const loadedRulesetId = useStore((store) => store.rules.activeRulesetId);
  const setRuleset = useStore((store) => store.rules.setRuleset);
  const [failedRulesetId, setFailedRulesetId] = useState<string>();

  useEffect(() => {
    if (
      collectionRulesetId &&
      collectionRulesetId !== loadedRulesetId &&
      collectionRulesetId !== failedRulesetId
    ) {
      setRuleset(collectionRulesetId).catch((e) => {
        logError("useHomebrewCollectionRuleset", e);
        setFailedRulesetId(collectionRulesetId);
      });
    }
  }, [collectionRulesetId, loadedRulesetId, setRuleset, failedRulesetId]);
}
