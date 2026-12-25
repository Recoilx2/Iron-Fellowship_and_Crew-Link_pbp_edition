import { getSupabaseClient } from "config/supabase.config";

/**
 * Whether the user is a GM of any campaign linked to the world --
 * the campaign half of the database's world-GM rule
 * (`private.is_world_gm`, ticket #370). The rule reads the
 * campaign_members roster (`role = 'gm'`), not the campaigns row's
 * denormalised gm_ids list, so this does too: linked campaigns the
 * user belongs to (campaign reads are membership-filtered), then
 * their own GM roster row among them. Fails closed: any read error
 * reads as not a GM, so a gate built on this hides rather than
 * shows.
 */
export async function getIsWorldGM(
  worldId: string,
  userId: string
): Promise<boolean> {
  const client = getSupabaseClient();
  const { data: campaigns, error } = await client
    .from("campaigns")
    .select("id")
    .eq("world_id", worldId);
  if (error || !campaigns || campaigns.length === 0) {
    return false;
  }
  const campaignIds = (campaigns as Array<{ id: string }>).map(
    (row) => row.id
  );
  const { data: memberships, error: memberError } = await client
    .from("campaign_members")
    .select("campaign_id")
    .eq("user_id", userId)
    .eq("role", "gm")
    .in("campaign_id", campaignIds);
  if (memberError || !memberships) {
    return false;
  }
  return memberships.length > 0;
}
