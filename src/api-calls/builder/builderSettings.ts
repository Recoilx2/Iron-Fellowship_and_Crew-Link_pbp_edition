import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import type {
  BuilderSettingsDocument,
  BuilderTarget,
} from "./_builder.type";
import {
  BUILDER_SETTINGS_TABLE,
  settingsRowToDocument,
  targetColumnsOf,
  type BuilderSettingsRow,
} from "./_getRef";

async function signedInUserId(action: string): Promise<string> {
  const { data: sessionData, error: sessionError } =
    await getSupabaseClient().auth.getSession();
  const userId = sessionData.session?.user.id;
  if (sessionError || !userId) {
    throw sessionError ?? new Error(`You must be logged in to ${action}.`);
  }
  return userId;
}

/**
 * Reads the signed-in user's builder settings: their model pick for
 * builder requests. Null until they save a pick. Other users' rows
 * never match, so each user's pick stays private. With a target (a
 * ruleset or a playset), a pick saved naming a different target does
 * not read back; a pick saved naming no target reads for any target,
 * as picks saved before targets existed did.
 */
export const fetchBuilderSettings = createApiFunction<
  BuilderTarget | void,
  BuilderSettingsDocument | null
>(async (target) => {
  const userId = await signedInUserId("read settings");
  const { data, error } = await getSupabaseClient()
    .from(BUILDER_SETTINGS_TABLE)
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) {
    throw error;
  }
  if (!data) {
    return null;
  }
  const row = data as unknown as BuilderSettingsRow;
  if (target) {
    const wanted = targetColumnsOf(target);
    const named = { ruleset_id: row.ruleset_id, playset_id: row.playset_id };
    const namesAnother =
      (named.ruleset_id !== null && named.ruleset_id !== wanted.ruleset_id) ||
      (named.playset_id !== null && named.playset_id !== wanted.playset_id);
    if (namesAnother) {
      return null;
    }
  }
  return settingsRowToDocument(row);
}, "Failed to read builder settings.");

/**
 * Saves the signed-in user's builder model pick (or null to clear it),
 * naming the target it was saved for when one is given; saved without
 * a target, the pick names none and reads for any target (the ruleset
 * builder page saves this way). One row per user (decision #307);
 * saving again replaces the user's own row, never another user's.
 */
export const saveBuilderSettings = createApiFunction<
  { model: string | null; target?: BuilderTarget },
  void
>(async (params) => {
  const userId = await signedInUserId("save settings");
  const target = targetColumnsOf(params.target);
  const trimmedModel = (params.model ?? "").trim();
  const { error } = await getSupabaseClient()
    .from(BUILDER_SETTINGS_TABLE)
    .upsert(
      {
        user_id: userId,
        ruleset_id: target.ruleset_id,
        playset_id: target.playset_id,
        model: trimmedModel.length > 0 ? trimmedModel : null,
      },
      { onConflict: "user_id" }
    );
  if (error) {
    throw error;
  }
}, "Failed to save builder settings.");
