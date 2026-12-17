import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { JOURNEY_PROMPT_SIGNAL } from "functions/journeyCounter";

/**
 * Adds one party-token move's hex steps to the campaign's journey
 * counter, through the database function of the same arithmetic
 * (#341): the caller must hold the campaign's party token or be one
 * of its GMs, and nobody else writes the counter. Only the client
 * that made the move calls this. Returns the "prompt now" signal when
 * the total reaches `hexes` (the counter resets to 0 in the same
 * statement), else null. The tokens slice posts the prompt on that
 * signal (#346).
 */
export const advanceJourneyCounter = createApiFunction<
  { campaignId: string; steps: number; hexes: number },
  string | null
>(async (params) => {
  const { data, error } = await getSupabaseClient().rpc(
    "advance_journey_counter",
    {
      p_campaign_id: params.campaignId,
      p_steps: params.steps,
      p_hexes: params.hexes,
    }
  );
  if (error) {
    throw error;
  }
  return data === JOURNEY_PROMPT_SIGNAL ? JOURNEY_PROMPT_SIGNAL : null;
}, "Failed to advance the journey counter.");
