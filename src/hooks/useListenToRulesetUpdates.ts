import { useEffect, useRef } from "react";

import type { Unsubscribe } from "api-calls/helpers.type";
import { listenToRulesetUpdates } from "api-calls/rulesets/listenToRulesetUpdates";
import { getSupabaseClient } from "config/supabase.config";
import { logError } from "functions/errorReference";

/**
 * Joins the live-update topic of one ruleset (#290) and calls `onUpdate`
 * when that ruleset changes, until the ruleset changes or the component
 * unmounts. The callback is read through a ref, so a fresh callback per
 * render never tears down and rejoins the topic.
 */
export function useListenToRulesetUpdates(
  rulesetId: string | undefined,
  onUpdate: () => void
) {
  const onUpdateRef = useRef(onUpdate);
  useEffect(() => {
    onUpdateRef.current = onUpdate;
  }, [onUpdate]);

  useEffect(() => {
    if (!rulesetId) return;
    let unsubscribe: Unsubscribe;
    try {
      unsubscribe = listenToRulesetUpdates(getSupabaseClient(), rulesetId, () =>
        onUpdateRef.current()
      );
    } catch (e) {
      logError("useListenToRulesetUpdates", e);
      return;
    }
    return unsubscribe;
  }, [rulesetId]);
}
