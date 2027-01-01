import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";

/**
 * How many campaign worlds were started from an adventure (#830):
 * the worlds naming it through their playset link, counted by the
 * database function of the same name. Only the adventure's creator
 * may ask -- the function refuses anyone else, so the rejection
 * carries the database error -- because the count runs over worlds
 * the creator cannot read. The archive screens read it to tell a
 * creator whether deleting the adventure would break a campaign
 * (#833).
 */
export const countPlaysetCampaignWorlds = createApiFunction<
  { playsetId: string },
  number
>(async (params) => {
  const { data, error } = await getSupabaseClient().rpc(
    "count_playset_campaign_worlds",
    { pid: params.playsetId }
  );
  if (error) {
    throw error;
  }
  if (typeof data !== "number" || !Number.isInteger(data) || data < 0) {
    throw new Error("Failed to count the adventure's campaigns.");
  }
  return data;
}, "Failed to count the adventure's campaigns.");
