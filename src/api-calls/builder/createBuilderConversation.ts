import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { BUILDER_CONVERSATIONS_TABLE } from "./_getRef";

/**
 * Starts a builder conversation on a ruleset, owned by the signed-in
 * ruleset creator. Only that creator may create one; anyone else fails
 * on the conversation access rules. The id is generated here so the
 * insert needs no RETURNING clause (notes convention, #69).
 */
export const createBuilderConversation = createApiFunction<
  { rulesetId: string; title?: string },
  string
>(async (params) => {
  const { rulesetId, title } = params;
  if (!rulesetId || rulesetId.trim().length === 0) {
    throw new Error("A ruleset is required to start a conversation.");
  }
  const { data: sessionData, error: sessionError } =
    await getSupabaseClient().auth.getSession();
  const ownerId = sessionData.session?.user.id;
  if (sessionError || !ownerId) {
    throw sessionError ?? new Error("You must be logged in to chat.");
  }
  const trimmed = (title ?? "").trim();
  const id = crypto.randomUUID();
  const { error } = await getSupabaseClient()
    .from(BUILDER_CONVERSATIONS_TABLE)
    .insert({
      id,
      ruleset_id: rulesetId,
      owner_id: ownerId,
      title: trimmed.length > 0 ? trimmed : "New conversation",
    });
  if (error) {
    throw error;
  }
  return id;
}, "Failed to start conversation.");
