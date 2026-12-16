import type { RulesetChangeKind } from "../../../../supabase/functions/shared/rulesetChanges";

/**
 * Display labels for the ruleset change kinds, shared by the
 * proposal card and the ruleset view so a kind reads the same in
 * both places.
 */
export const KIND_LABELS: Record<RulesetChangeKind, string> = {
  move: "Move",
  "oracle-table": "Oracle table",
  asset: "Asset",
  stat: "Stat",
  meter: "Condition meter",
  setting: "Setting",
};
