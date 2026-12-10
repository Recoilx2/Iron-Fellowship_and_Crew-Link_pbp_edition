import { useEffect, useState } from "react";
import {
  list as listRulesets,
  RulesetCatalogueEntry,
} from "data/rulesetCatalogue";
import { logError } from "functions/errorReference";

export interface RulesetCatalogueSelection {
  rulesetId: string;
  setRulesetId: (rulesetId: string) => void;
  rulesets: RulesetCatalogueEntry[];
  loadFailed: boolean;
}

/**
 * The catalogue's rulesets for a picker, and the pick itself: starts on
 * classic and lists only entries that have a row (the create-campaign
 * picker's rule, #305), shared by every picker so they cannot drift
 * apart. A failed read reports `loadFailed` instead of reading as an
 * empty picker (#455). While `enabled` is false nothing is read.
 */
export function useRulesetCatalogue(
  enabled: boolean
): RulesetCatalogueSelection {
  const [rulesetId, setRulesetId] = useState<string>("classic");
  const [rulesets, setRulesets] = useState<RulesetCatalogueEntry[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    setLoadFailed(false);
    listRulesets()
      .then((entries) => {
        if (cancelled) {
          return;
        }
        const withRows = entries.filter((entry) => entry.hasRow);
        setRulesets(withRows);
        setLoadFailed(false);
        setRulesetId((current) =>
          withRows.some((entry) => entry.id === current)
            ? current
            : withRows.find((entry) => entry.id === "classic")?.id ??
              withRows[0]?.id ??
              current
        );
      })
      .catch((e) => {
        logError("useRulesetCatalogue", e);
        if (!cancelled) {
          setLoadFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  return { rulesetId, setRulesetId, rulesets, loadFailed };
}
