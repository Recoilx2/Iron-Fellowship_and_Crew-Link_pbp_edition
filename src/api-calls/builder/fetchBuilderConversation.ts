import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import type { BuilderConversationWithMessages } from "./_builder.type";
import {
  BUILDER_CONVERSATIONS_TABLE,
  BUILDER_MESSAGES_TABLE,
  conversationRowToDocument,
  messageRowToDocument,
  type BuilderConversationRow,
  type BuilderMessageRow,
} from "./_getRef";

/**
 * Reads one builder conversation back with its messages, oldest first.
 * Null when no such conversation is visible to the signed-in user: the
 * access rules return no row to anyone but its target's creator as
 * owner, so another user's read is indistinguishable from a missing
 * conversation and leaks nothing. A failed read rejects.
 */
export const fetchBuilderConversation = createApiFunction<
  { conversationId: string },
  BuilderConversationWithMessages | null
>(async (params) => {
  const { conversationId } = params;
  if (!conversationId || conversationId.trim().length === 0) {
    throw new Error("A conversation is required to read it.");
  }
  const client = getSupabaseClient();
  const { data, error } = await client
    .from(BUILDER_CONVERSATIONS_TABLE)
    .select("*")
    .eq("id", conversationId)
    .maybeSingle();
  if (error) {
    throw error;
  }
  if (!data) {
    return null;
  }
  const conversation = data as unknown as BuilderConversationRow;
  const { data: messageData, error: messageError } = await client
    .from(BUILDER_MESSAGES_TABLE)
    .select("*")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });
  if (messageError) {
    throw messageError;
  }
  return {
    conversation: {
      id: conversation.id,
      rulesetId: conversation.ruleset_id,
      playsetId: conversation.playset_id,
      ownerId: conversation.owner_id,
      ...conversationRowToDocument(conversation),
    },
    messages: ((messageData ?? []) as unknown as BuilderMessageRow[]).map(
      (row) => ({
        id: row.id,
        conversationId: row.conversation_id,
        ...messageRowToDocument(row),
      })
    ),
  };
}, "Failed to read builder conversation.");
