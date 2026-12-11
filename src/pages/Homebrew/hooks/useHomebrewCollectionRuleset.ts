import { useCallback, useEffect, useState } from "react";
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
 *
 * The page renders from this hook's state, so no page reads the active
 * ruleset itself: while the collection's ruleset is still loading no
 * section may build against another ruleset's rules, and a failed load
 * replaces the sections with the error and a retry (the #298 pattern)
 * instead of leaving cleared-store content under a banner. Retrying
 * clears the failed id and bumps the attempt, so a transient failure
 * recovers without a page reload.
 */
export function useHomebrewCollectionRuleset(
  collectionRulesetId: string | undefined,
) {
  const loadedRulesetId = useStore((store) => store.rules.activeRulesetId);
  const setRuleset = useStore((store) => store.rules.setRuleset);
  const [failedRulesetId, setFailedRulesetId] = useState<string>();
  const [loadAttempt, setLoadAttempt] = useState(0);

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
  }, [
    collectionRulesetId,
    loadedRulesetId,
    setRuleset,
    failedRulesetId,
    loadAttempt,
  ]);

  const retryLoad = useCallback(() => {
    setFailedRulesetId(undefined);
    setLoadAttempt((attempt) => attempt + 1);
  }, []);

  const loadFailed =
    !!collectionRulesetId && failedRulesetId === collectionRulesetId;

  return {
    awaitingRulesetLoad:
      !!collectionRulesetId &&
      !loadFailed &&
      collectionRulesetId !== loadedRulesetId,
    loadFailed,
    retryLoad,
  };
}
