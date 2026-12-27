import type { Datasworn } from "@datasworn-community/core";
import { getSupabaseClient } from "config/supabase.config";
import { RULESETS_TABLE } from "./_getRef";
import { createApiFunction } from "api-calls/createApiFunction";

/**
 * Saves a copy of an existing ruleset as a new user ruleset created by
 * the caller (#314), holding the source's full Datasworn content and
 * settings and pointing back at the source with `copied_from` -- null
 * when the source has no rulesets row for the foreign key to name
 * (a config-file ruleset before its stack-start row). The
 * content and settings come from the catalogue load, so built-in and
 * config-file rulesets copy too. The database generates the id and
 * row-level security requires the creator to be the caller, so copying
 * another user's ruleset still makes the copier its creator. Any
 * failure throws and takes the usual generic message plus a reference.
 * The copy's name is the optional `name` the caller asked for (#726),
 * else "Copy of <source>".
 */
export const copyRuleset = createApiFunction<
  {
    creator: string;
    sourceName: string;
    package: Datasworn.Ruleset;
    settings: Record<string, unknown>;
    copiedFrom: string | null;
    /** The copy's name; left out, it is "Copy of <source name>". */
    name?: string;
  },
  string
>(async (params) => {
  const {
    creator,
    sourceName,
    package: rulesetPackage,
    settings,
    copiedFrom,
    name,
  } = params;
  const { data, error } = await getSupabaseClient()
    .from(RULESETS_TABLE)
    .insert({
      name: name ?? `Copy of ${sourceName}`,
      creator,
      source: "user",
      content: rulesetPackage,
      settings,
      copied_from: copiedFrom,
    })
    .select("id")
    .single();
  if (error) {
    throw error;
  }
  if (!data) {
    throw new Error("Failed to copy ruleset.");
  }
  return (data as unknown as { id: string }).id;
}, "Failed to copy ruleset.");
