import { adminClient, type StackConfig } from "./fixtures";

/**
 * Makes an adventure readable by every signed-in user, so a second
 * user (another person, a second GM or an importer) can open or
 * start from it in a spec (#883, #828). New adventures are private to
 * their creator, so the helper turns the adventure's shared switch on
 * with the admin client -- the creator's own update call is what the
 * share switch on screen uses, and a spec needs the row shared before
 * its second user signs in.
 */
export async function shareAdventure(
  config: StackConfig,
  playsetId: string
): Promise<void> {
  const { data, error } = await adminClient(config)
    .from("playsets")
    .update({ shared: true })
    .eq("id", playsetId)
    .select("id")
    .maybeSingle();
  if (error || !data) {
    throw new Error(
      `e2e: could not share the adventure ${playsetId}: ${error?.message ?? "no row"}`
    );
  }
}
