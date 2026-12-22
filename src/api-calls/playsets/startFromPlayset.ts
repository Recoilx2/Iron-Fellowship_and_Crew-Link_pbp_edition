import { getSupabaseClient } from "config/supabase.config";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { createApiFunction } from "api-calls/createApiFunction";

/**
 * Starts a campaign from a playset (#371): one database call creates the
 * campaign, creates a new world owned by the caller and linked to it, and
 * copies the playset's locations, NPCs, lore, their GM details and notes
 * (public and GM-only, contents included) and its introduction into that
 * world, remapping every id. Any signed-in user may start from any
 * playset; the copy is independent of the playset from then on, and a
 * failure leaves no campaign or world behind. Returns the new campaign
 * and world ids.
 */
export const startFromPlayset = createApiFunction<
  {
    playsetId: string;
    campaignName: string;
    campaignType: CampaignType;
    /** The picked catalogue ruleset id; `classic` when the caller does not pick. */
    rulesetId?: string;
  },
  { campaignId: string; worldId: string }
>(async (params) => {
  const { data, error } = await getSupabaseClient().rpc(
    "start_campaign_from_playset",
    {
      pid: params.playsetId,
      cname: params.campaignName,
      ctype: params.campaignType,
      cruleset: params.rulesetId ?? "classic",
    }
  );
  if (error || !data) {
    throw error ?? new Error("Failed to start a campaign from the playset.");
  }
  const row = Array.isArray(data) ? data[0] : data;
  const campaignId = row?.campaign_id;
  const worldId = row?.world_id;
  if (typeof campaignId !== "string" || typeof worldId !== "string") {
    throw new Error("Failed to start a campaign from the playset.");
  }
  return { campaignId, worldId };
}, "Failed to start a campaign from the playset.");
