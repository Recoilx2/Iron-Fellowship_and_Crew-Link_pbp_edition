import { getSupabaseClient } from "config/supabase.config";
import type { RulesetChange } from "../../../supabase/functions/shared/rulesetChanges";
import { RULESET_CHANGES_TABLE } from "./_getRef";

/**
 * One recorded applied change (#320), as the ruleset view lists it
 * (#322): the change itself with the object before and after it,
 * whether it has been undone, and — for an undo row — the change it
 * undid. Readable only by the ruleset's creator (decision #307); no
 * client writes these rows directly.
 */
export interface AppliedRulesetChange {
  id: string;
  change: RulesetChange;
  before: unknown;
  after: unknown;
  undone: boolean;
  undoOf: string | null;
  /** Who applied it: a user id, or null when that user is gone. */
  appliedBy?: string | null;
  createdAt: string;
}

interface RulesetChangeRow {
  id: string;
  change: RulesetChange;
  before_object: unknown;
  after_object: unknown;
  undone: boolean;
  undo_of: string | null;
  applied_by: string | null;
  created_at: string;
}

/**
 * A ruleset's recorded changes, newest first (#322). A failed read
 * rejects rather than reading as no history.
 */
export async function listRulesetChanges(params: {
  rulesetId: string;
}): Promise<AppliedRulesetChange[]> {
  const { data, error } = await getSupabaseClient()
    .from(RULESET_CHANGES_TABLE)
    .select(
      "id,change,before_object,after_object,undone,undo_of,applied_by,created_at"
    )
    .eq("ruleset_id", params.rulesetId)
    .order("created_at", { ascending: false });
  if (error) {
    throw new Error(`ruleset_changes request failed: ${error.message}`);
  }
  return ((data ?? []) as unknown as RulesetChangeRow[])
    .filter((row) => typeof row?.id === "string")
    .map((row) => ({
      id: row.id,
      change: row.change,
      before: row.before_object ?? null,
      after: row.after_object ?? null,
      undone: row.undone === true,
      undoOf: typeof row.undo_of === "string" ? row.undo_of : null,
      appliedBy: typeof row.applied_by === "string" ? row.applied_by : null,
      createdAt: row.created_at,
    }));
}
