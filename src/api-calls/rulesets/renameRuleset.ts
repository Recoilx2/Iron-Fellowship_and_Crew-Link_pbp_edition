import { getSupabaseClient } from "config/supabase.config";
import { RULESETS_TABLE } from "./_getRef";
import { createApiFunction } from "api-calls/createApiFunction";

/**
 * Renames a ruleset (#736): a plain name update that writes the name and
 * nothing else, never the content or the settings, and records no change
 * in the ruleset's history. Row-level security allows the update only on
 * the caller's own user ruleset. Returns the row's id, its new name and
 * the `updated_at` the update left (the database's timestamp trigger
 * moves it), so a page holding a snapshot for the change module can keep
 * it current. Any failure throws and takes the usual generic message
 * plus a reference.
 */
export const renameRuleset = createApiFunction<
  { rulesetId: string; name: string },
  { id: string; name: string; updatedAt: string }
>(async (params) => {
  const { data, error } = await getSupabaseClient()
    .from(RULESETS_TABLE)
    .update({ name: params.name })
    .eq("id", params.rulesetId)
    .select("id,name,updated_at")
    .single();
  if (error) {
    throw error;
  }
  if (!data) {
    throw new Error("Failed to rename ruleset.");
  }
  const row = data as unknown as {
    id: string;
    name: string;
    updated_at: string;
  };
  return { id: row.id, name: row.name, updatedAt: row.updated_at };
}, "Failed to rename ruleset.");
