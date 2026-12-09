import { getSupabaseClient } from "config/supabase.config";
import { RULESETS_TABLE } from "./_getRef";
import { createApiFunction } from "api-calls/createApiFunction";

/**
 * The result of deleting a ruleset (#288): the row is gone, or the database
 * refused because a campaign or character still uses it.
 */
export type DeleteRulesetResult = "deleted" | "in-use";

/**
 * Deletes a ruleset the caller created. Row-level security refuses anyone
 * else's row (no row comes back), and the campaigns' and characters'
 * foreign keys refuse a ruleset still in use, which reports "in-use" so
 * the page can say so plainly instead of the generic failure. Any other
 * failure throws and takes the usual generic message plus a reference.
 */
export const deleteRuleset = createApiFunction<
  { rulesetId: string },
  DeleteRulesetResult
>(async (params) => {
  const { rulesetId } = params;
  const { data, error } = await getSupabaseClient()
    .from(RULESETS_TABLE)
    .delete()
    .eq("id", rulesetId)
    .select("id");
  if (error) {
    if (error.code === "23503") {
      return "in-use";
    }
    throw error;
  }
  if (!data || data.length === 0) {
    throw new Error("Ruleset not found");
  }
  return "deleted";
}, "Failed to delete ruleset.");
