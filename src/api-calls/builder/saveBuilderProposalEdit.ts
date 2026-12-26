import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { BUILDER_MESSAGES_TABLE } from "./_getRef";

/**
 * Saves the creator's edited version of a proposal (#381) on the
 * builder message that carried it, beside the original proposal: a
 * reload then shows the edited version, and Apply sends it. Only
 * the conversation's creator-owner may write -- anyone else's update
 * matches no row, which reads as "message not found" -- and the
 * database refuses the save unless the proposal is still pending.
 * The edited version's shape is the caller's to check (the playset
 * edit form validates it with the shared proposal shape check).
 */
export const saveBuilderProposalEdit = createApiFunction<
  { messageId: string; editedProposal: unknown },
  void
>(async (params) => {
  const { messageId, editedProposal } = params;
  if (!messageId || messageId.trim().length === 0) {
    throw new Error("A message is required to save an edited proposal.");
  }
  if (editedProposal === null || editedProposal === undefined) {
    throw new Error("An edited proposal is required to save it.");
  }
  const { data, error } = await getSupabaseClient()
    .from(BUILDER_MESSAGES_TABLE)
    .update({ edited_proposal: editedProposal })
    .eq("id", messageId)
    .select("id");
  if (error || !data || data.length === 0) {
    throw error ?? new Error("Message not found.");
  }
}, "Failed to save the edited proposal.");
