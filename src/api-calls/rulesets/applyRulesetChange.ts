import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import type {
  RulesetChange,
  RulesetContent,
  RulesetSettings,
} from "../../../supabase/functions/shared/rulesetChanges";

/**
 * Applies one builder change to a user ruleset the caller created, in
 * one database step (#320, decisions #307 and #330): the new content
 * and settings (the change module's result over the ruleset the caller
 * read), the change with the object before and after it, and the
 * `updated_at` that content was computed from. The database function
 * refuses anyone but the creator, refuses when the ruleset changed
 * meanwhile ("the ruleset changed; try again"), and only then writes
 * the content and settings, records the change and returns its id
 * with the ruleset's new `updated_at` -- every refusal leaves the
 * ruleset, its history and any proposal message untouched, and the
 * rejection carries the database error so callers show its message.
 *
 * Two marks ride along in the same step, each refused when it does not
 * belong here: `undoOf` names the recorded change this call undoes
 * (another ruleset's change, or one already undone, is refused), and
 * `proposalMessageId` names the pending proposal message this call
 * applies, which the function marks applied (a message outside the
 * caller's conversation on this ruleset is refused).
 */
export const applyRulesetChange = createApiFunction<
  {
    rulesetId: string;
    content: RulesetContent;
    settings: RulesetSettings;
    change: RulesetChange;
    before: unknown;
    after: unknown;
    expectedUpdatedAt: string;
    undoOf?: string | null;
    proposalMessageId?: string | null;
  },
  { changeId: string; updatedAt: string }
>(async (params) => {
  const { data, error } = await getSupabaseClient().rpc(
    "apply_ruleset_change",
    {
      p_ruleset_id: params.rulesetId,
      p_content: params.content,
      p_settings: params.settings,
      p_change: params.change,
      p_before: params.before ?? null,
      p_after: params.after ?? null,
      p_expected_updated_at: params.expectedUpdatedAt,
      p_undo_of: params.undoOf ?? null,
      p_proposal_message_id: params.proposalMessageId ?? null,
    }
  );
  if (error) {
    throw error;
  }
  const rows = (Array.isArray(data) ? data : []) as Array<{
    change_id?: unknown;
    ruleset_updated_at?: unknown;
  }>;
  const row = rows[0];
  if (
    !row ||
    typeof row.change_id !== "string" ||
    typeof row.ruleset_updated_at !== "string"
  ) {
    throw new Error(
      "The change was applied but no recorded change was returned."
    );
  }
  return { changeId: row.change_id, updatedAt: row.ruleset_updated_at };
}, "Failed to apply the change to the ruleset.");
