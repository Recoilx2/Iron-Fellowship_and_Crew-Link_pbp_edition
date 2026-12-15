import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { BUILDER_MESSAGES_TABLE } from "./_getRef";

/**
 * The outcomes a creator can save on their own proposal: applied or
 * dismissed. "Pending" is where a proposal starts and "invalid" is
 * saved by the server on insert (decision #330); neither is saved here,
 * and the database refuses any other move besides pending -> applied
 * or dismissed.
 */
export type BuilderProposalOutcome = "applied" | "dismissed";

/**
 * Remembers what the ruleset's creator did with a proposal, on the
 * builder message that carried it. Only the creator-owner may write;
 * anyone else's update matches no row, which reads as "message not
 * found", and the database refuses a move that is not from pending.
 */
export const saveBuilderProposalState = createApiFunction<
  { messageId: string; state: BuilderProposalOutcome },
  void
>(async (params) => {
  const { messageId, state } = params;
  if (!messageId || messageId.trim().length === 0) {
    throw new Error("A message is required to save a proposal state.");
  }
  if (state !== "applied" && state !== "dismissed") {
    throw new Error(
      "A proposal state can only be saved as applied or dismissed."
    );
  }
  const { data, error } = await getSupabaseClient()
    .from(BUILDER_MESSAGES_TABLE)
    .update({ proposal_state: state })
    .eq("id", messageId)
    .select("id");
  if (error || !data || data.length === 0) {
    throw error ?? new Error("Message not found.");
  }
}, "Failed to save the proposal state.");
