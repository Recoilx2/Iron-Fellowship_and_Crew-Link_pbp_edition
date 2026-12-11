import type { Datasworn } from "@datasworn-community/core";
import { getSupabaseClient } from "config/supabase.config";
import { RULESETS_TABLE } from "./_getRef";
import { createApiFunction } from "api-calls/createApiFunction";

/**
 * Replaces a ruleset's name, content and settings with an imported
 * file's (#289, importing over a ruleset the caller created) and
 * returns the row's catalogue id. Row-level security allows the update
 * only on the caller's own user ruleset, and its check keeps the
 * source and creator, so neither can change here. The page refuses a
 * file whose Datasworn id differs from the ruleset's current one
 * before calling this (#305), which keeps campaigns' stored move ids
 * and expansions valid. Any failure throws and takes the usual generic
 * message plus a reference.
 */
export const updateRuleset = createApiFunction<
  {
    rulesetId: string;
    name: string;
    package: Datasworn.Ruleset;
    settings: Record<string, unknown>;
  },
  string
>(async (params) => {
  const { rulesetId, name, package: rulesetPackage, settings } = params;
  const { data, error } = await getSupabaseClient()
    .from(RULESETS_TABLE)
    .update({
      name,
      content: rulesetPackage,
      settings,
    })
    .eq("id", rulesetId)
    .select("id")
    .single();
  if (error) {
    throw error;
  }
  if (!data) {
    throw new Error("Failed to update ruleset.");
  }
  return (data as unknown as { id: string }).id;
}, "Failed to update ruleset.");
