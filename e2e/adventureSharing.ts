import { adminClient, type StackConfig } from "./fixtures";

/**
 * Makes an adventure readable by every signed-in user, so a second
 * user (another person, a second GM or an importer) can open or
 * start from it in a spec (#883). Today every adventure already is,
 * so this only confirms the row exists with the admin client; the
 * ticket that makes new adventures private to their creator changes
 * this helper to set the adventure's shared switch instead, and no
 * spec changes.
 */
export async function shareAdventure(
  config: StackConfig,
  playsetId: string
): Promise<void> {
  const { data, error } = await adminClient(config)
    .from("playsets")
    .select("id")
    .eq("id", playsetId)
    .maybeSingle();
  if (error || !data) {
    throw new Error(
      `e2e: could not confirm the adventure ${playsetId} exists: ${error?.message ?? "no row"}`
    );
  }
}
