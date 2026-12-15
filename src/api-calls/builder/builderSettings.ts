import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import type { BuilderSettingsDocument } from "./_builder.type";
import {
  BUILDER_SETTINGS_TABLE,
  settingsRowToDocument,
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
 * never match, so each user's pick stays private.
 */
export const fetchBuilderSettings = createApiFunction<
  void,
  BuilderSettingsDocument | null
>(async () => {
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
  return settingsRowToDocument(data as unknown as BuilderSettingsRow);
}, "Failed to read builder settings.");

/**
 * Saves the signed-in user's builder model pick (or null to clear it).
 * One row per user (decision #307); saving again replaces the user's
 * own row, never another user's.
 */
export const saveBuilderSettings = createApiFunction<
  { model: string | null },
  void
>(async (params) => {
  const userId = await signedInUserId("save settings");
  const trimmedModel = (params.model ?? "").trim();
  const { error } = await getSupabaseClient()
    .from(BUILDER_SETTINGS_TABLE)
    .upsert(
      {
        user_id: userId,
        model: trimmedModel.length > 0 ? trimmedModel : null,
      },
      { onConflict: "user_id" }
    );
  if (error) {
    throw error;
  }
}, "Failed to save builder settings.");
