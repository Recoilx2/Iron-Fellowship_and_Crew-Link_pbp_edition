import { getSupabaseClient } from "config/supabase.config";
import { RULESETS_TABLE, readRulesetRow, type RulesetTableRow } from "./_getRef";

/**
 * One rulesets-table row by its content's Datasworn id, or undefined when
 * no row carries it. Homebrew collections file a ruleset by that id
 * (#299), which for a user ruleset is not its row id (#272), so the
 * catalogue resolves the filed id back to its row through this read
 * (#304). A failed read rejects, as in `getRulesetRow` (#455).
 */
export async function getRulesetRowByDataswornId(params: {
  dataswornId: string;
}): Promise<RulesetTableRow | undefined> {
  const { data, error } = await getSupabaseClient()
    .from(RULESETS_TABLE)
    .select("id,name,creator,source,content,settings,copied_from")
    .eq("content->>'_id'", params.dataswornId)
    .limit(1)
    .maybeSingle();
  if (error) {
    throw new Error(`rulesets request failed: ${error.message}`);
  }
  return data ? readRulesetRow(data) : undefined;
}
