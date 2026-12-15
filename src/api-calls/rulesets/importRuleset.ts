import type { Datasworn } from "@datasworn-community/core";
import { getSupabaseClient } from "config/supabase.config";
import { RULESETS_TABLE } from "./_getRef";
import { createApiFunction } from "api-calls/createApiFunction";

/**
 * Saves an imported ruleset file as a new user ruleset created by the
 * caller (#289) and returns the new row's catalogue id. The database
 * generates the id and row-level security requires the creator to be
 * the caller, so importing another user's file still makes the
 * importer its creator. Any failure throws and takes the usual generic
 * message plus a reference; the page has already named every refusal
 * the file itself can earn before it calls this.
 */
export const importRuleset = createApiFunction<
  {
    creator: string;
    name: string;
    package: Datasworn.Ruleset;
    settings: Record<string, unknown>;
  },
  string
>(async (params) => {
  const { creator, name, package: rulesetPackage, settings } = params;
  const { data, error } = await getSupabaseClient()
    .from(RULESETS_TABLE)
    .insert({
      name,
      creator,
      source: "user",
      content: rulesetPackage,
      settings,
    })
    .select("id")
    .single();
  if (error) {
    throw error;
  }
  if (!data) {
    throw new Error("Failed to import ruleset.");
  }
  return (data as unknown as { id: string }).id;
}, "Failed to import ruleset.");
