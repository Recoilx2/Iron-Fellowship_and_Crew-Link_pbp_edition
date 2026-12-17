import { getSupabaseClient } from "config/supabase.config";
import { RULESETS_TABLE, readRulesetRow, type RulesetTableRow } from "./_getRef";

/**
 * One rulesets-table row by id -- content, settings and `updated_at`
 * included, so the builder page can host proposal cards and apply
 * them from the snapshot it read (#321) -- or undefined when no such
 * row exists. A failed read rejects: callers must not mistake a
 * failure for a missing row (#455).
 */
export async function getRulesetRow(params: {
  rulesetId: string;
}): Promise<RulesetTableRow | undefined> {
  const { data, error } = await getSupabaseClient()
    .from(RULESETS_TABLE)
    .select("id,name,creator,source,content,settings,copied_from,updated_at")
    .eq("id", params.rulesetId)
    .maybeSingle();
  if (error) {
    throw new Error(`rulesets request failed: ${error.message}`);
  }
  return data ? readRulesetRow(data) : undefined;
}
