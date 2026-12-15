import { getSupabaseClient } from "config/supabase.config";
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
export async function fetchBuilderSettings(): Promise<BuilderSettingsDocument | null> {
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
}

/**
 * Saves the signed-in user's builder model pick (or null to clear it).
 * One row per user (decision #307); saving again replaces the user's
 * own row, never another user's.
 */
export async function saveBuilderSettings(params: {
  model: string | null;
}): Promise<void> {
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
}
