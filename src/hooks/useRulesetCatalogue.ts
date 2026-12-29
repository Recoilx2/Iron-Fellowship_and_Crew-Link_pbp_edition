import { useEffect, useState } from "react";
import {
  list as listRulesets,
  type RulesetCatalogueEntry,
} from "data/rulesetCatalogue";
import { shownReference } from "functions/errorReference";

export interface UseRulesetCatalogueOptions {
  /** Load only while true (a dialog loads on open). Defaults to true. */
  enabled?: boolean;
  /** List only entries with a rulesets-table row (decision #305). */
  hasRowOnly?: boolean;
}

/**
 * The catalogue behind a ruleset picker: its entries, whether the read
 * failed, and the pick, which starts on `classic` and falls back to it
 * (else the first entry) when the listed entries do not include it.
 * `entries` is null until the first read settles.
 */
export function useRulesetCatalogue(
  options: UseRulesetCatalogueOptions = {}
) {
  const { enabled = true, hasRowOnly = false } = options;
  const [entries, setEntries] = useState<RulesetCatalogueEntry[] | null>(
    null
  );
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadFailureRef, setLoadFailureRef] = useState<string | null>(null);
  const [pickedId, setPickedId] = useState<string>("classic");

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    setLoadFailed(false);
    listRulesets()
      .then((loaded) => {
        if (cancelled) {
          return;
        }
        const visible = hasRowOnly
          ? loaded.filter((entry) => entry.hasRow)
          : loaded;
        setEntries(visible);
        setLoadFailed(false);
        setLoadFailureRef(null);
        setPickedId((current) =>
          visible.some((entry) => entry.id === current)
            ? current
            : visible.find((entry) => entry.id === "classic")?.id ??
              visible[0]?.id ??
              current
        );
      })
      .catch((e) => {
        if (!cancelled) {
          // ShownReference logs the failure under its ref, so a surface
          // can show the same code instead of the error's own words.
          setLoadFailureRef(shownReference(e, "useRulesetCatalogue"));
          setLoadFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, hasRowOnly]);

  return { entries, loadFailed, loadFailureRef, pickedId, setPickedId };
}
