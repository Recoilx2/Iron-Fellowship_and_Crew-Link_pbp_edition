import { applyRulesetChange } from "api-calls/rulesets/applyRulesetChange";
import {
  recordedChange,
  undoChange,
  type RulesetContent,
  type RulesetContentValidator,
  type RulesetSettings,
} from "../../../supabase/functions/shared/rulesetChanges";
import type { AppliedRulesetChange } from "./listRulesetChanges";

/**
 * Undoes one recorded applied change on a user ruleset the caller
 * created (#322, decisions #307, #328 and #330): builds the inverse
 * change with the change module over the ruleset as it stands,
 * refusing with the module's message when the object has changed
 * since the recorded change was applied, and otherwise calls the
 * creator-only apply function (#320) with `undoOf` — so restoring
 * the recorded before and marking the change undone happen in one
 * step, and the inverse change is recorded in its place. A refused
 * undo (the module's, or the database's) rejects with its message
 * and saves nothing.
 */
export async function undoRulesetChange(params: {
  rulesetId: string;
  content: RulesetContent;
  settings: RulesetSettings;
  expectedUpdatedAt: string;
  recorded: AppliedRulesetChange;
  validate: RulesetContentValidator;
}): Promise<{
  content: RulesetContent;
  settings: RulesetSettings;
  updatedAt: string;
  changeId: string;
}> {
  const result = undoChange(
    { content: params.content, settings: params.settings },
    {
      change: params.recorded.change,
      before: params.recorded.before,
      after: params.recorded.after,
    },
    params.validate
  );
  if ("refused" in result) {
    throw new Error(result.refused);
  }
  const applied = await applyRulesetChange({
    rulesetId: params.rulesetId,
    content: result.content,
    settings: result.settings,
    change: recordedChange(result.inverse, result.beforeIndex),
    before: result.before,
    after: result.after,
    expectedUpdatedAt: params.expectedUpdatedAt,
    undoOf: params.recorded.id,
  });
  return {
    content: result.content,
    settings: result.settings,
    updatedAt: applied.updatedAt,
    changeId: applied.changeId,
  };
}
