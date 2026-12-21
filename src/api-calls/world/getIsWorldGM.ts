import { getSupabaseClient } from "config/supabase.config";

/**
 * Whether the user is a GM of any campaign linked to the world --
 * the campaign half of the database's world-GM rule
 * (`private.is_world_gm`, ticket #370). Campaign reads are
 * membership-filtered, so a player sees the linked campaign but is
 * not in its gm_ids, and an outsider sees no campaign at all. Fails
 * closed: any read error reads as not a GM, so a gate built on this
 * hides rather than shows.
 */
export async function getIsWorldGM(
  worldId: string,
  userId: string
): Promise<boolean> {
  const { data, error } = await getSupabaseClient()
    .from("campaigns")
    .select("gm_ids")
    .eq("world_id", worldId);
  if (error || !data) {
    return false;
  }
  return (data as Array<{ gm_ids?: string[] | null }>).some((row) =>
    (row.gm_ids ?? []).includes(userId)
  );
}
