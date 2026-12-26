import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import type { BuilderTarget } from "./_builder.type";
import { BUILDER_CONVERSATIONS_TABLE, targetColumnsOf } from "./_getRef";

/**
 * Starts a builder conversation on its target (a ruleset or a playset,
 * exactly one), owned by the signed-in creator of that target. Only
 * that creator may create one; anyone else fails on the conversation
 * access rules. The id is generated here so the insert needs no
 * RETURNING clause (notes convention, #69).
 */
export const createBuilderConversation = createApiFunction<
  BuilderTarget & { title?: string },
  string
>(async (params) => {
  const { title } = params;
  const target = targetColumnsOf(params);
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
      ruleset_id: target.ruleset_id,
      playset_id: target.playset_id,
      owner_id: ownerId,
      title: trimmed.length > 0 ? trimmed : "New conversation",
    });
  if (error) {
    throw error;
  }
  return id;
}, "Failed to start conversation.");
