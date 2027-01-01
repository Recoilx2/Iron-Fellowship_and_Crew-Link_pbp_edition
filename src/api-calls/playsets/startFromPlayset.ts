import { getSupabaseClient } from "config/supabase.config";
import { CampaignType } from "api-calls/campaign/_campaign.type";
import { createApiFunction } from "api-calls/createApiFunction";

/** One playset image to copy into the new world (#486): the object in the
 *  private `playset-images` bucket and the path it lands at under the
 *  copied item's folder in `world-images`. */
export interface PlaysetImageCopy {
  sourcePath: string;
  targetPath: string;
}

/**
 * Starts a campaign from a playset (#371): one database call creates the
 * campaign, creates a new world owned by the caller and linked to it, and
 * copies the playset's locations, NPCs, lore, their GM details and notes
 * (public and GM-only, contents included) and its introduction into that
 * world, remapping every id. The adventure's creator, or any signed-in
 * user starting from an adventure shared with the other GMs (#828), may
 * start from it; anyone else is refused. The copy is independent of the
 * playset from then on, and a
 * failure leaves no campaign or world behind. Returns the new campaign
 * and world ids, the recorded playset start, and every playset image to
 * copy into the new world (#486): the caller may read those images until
 * it records the copy complete with completePlaysetImageCopy.
 */
export const startFromPlayset = createApiFunction<
  {
    playsetId: string;
    campaignName: string;
    campaignType: CampaignType;
    /** The picked catalogue ruleset id; `classic` when the caller does not pick. */
    rulesetId?: string;
  },
  {
    campaignId: string;
    worldId: string;
    /** The start recording this copy (#486); its read grant ends on completion. */
    playsetStartId: string;
    /** Every playset image to copy, paired with its world target path. */
    imageCopies: PlaysetImageCopy[];
  }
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
  const playsetStartId = row?.playset_start_id;
  const imageCopies = row?.image_copies;
  if (
    typeof campaignId !== "string" ||
    typeof worldId !== "string" ||
    typeof playsetStartId !== "string" ||
    !Array.isArray(imageCopies) ||
    imageCopies.some(
      (copy) =>
        typeof copy?.sourcePath !== "string" ||
        typeof copy?.targetPath !== "string"
    )
  ) {
    throw new Error("Failed to start a campaign from the playset.");
  }
  return { campaignId, worldId, playsetStartId, imageCopies };
}, "Failed to start a campaign from the playset.");

/**
 * Records a playset start's image copy complete (#486): only the GM who
 * started from the playset may record it, and from then on they can no
 * longer read the playset's images (unless they created the playset).
 * Recording it twice changes nothing.
 */
export const completePlaysetImageCopy = createApiFunction<
  { playsetStartId: string },
  void
>(async (params) => {
  const { error } = await getSupabaseClient().rpc(
    "complete_playset_image_copy",
    { start_id: params.playsetStartId }
  );
  if (error) {
    throw error;
  }
}, "Failed to record the playset image copy complete.");
