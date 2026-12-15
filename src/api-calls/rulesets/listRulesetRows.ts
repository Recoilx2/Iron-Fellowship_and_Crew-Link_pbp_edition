import { getSupabaseClient } from "config/supabase.config";
import { RULESETS_TABLE, readRulesetRow, type RulesetTableRow } from "./_getRef";

/**
 * Every row of the rulesets table, shaped for the catalogue. Listing needs
 * no row's Datasworn content, which can be large, so it is not selected.
 * A failed read rejects: callers must not mistake a failure for an empty
 * catalogue (#455).
 */
export async function listRulesetRows(): Promise<RulesetTableRow[]> {
  const { data, error } = await getSupabaseClient()
    .from(RULESETS_TABLE)
    .select("id,name,creator,source,settings,copied_from");
  if (error) {
    throw new Error(`rulesets request failed: ${error.message}`);
  }
  return (data ?? [])
    .map(readRulesetRow)
    .filter((row): row is RulesetTableRow => row !== undefined);
}
