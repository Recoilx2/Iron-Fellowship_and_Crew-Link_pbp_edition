import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import type {
  BuilderConversationWithId,
  BuilderTarget,
} from "./_builder.type";
import {
  BUILDER_CONVERSATIONS_TABLE,
  conversationRowToDocument,
  targetColumnsOf,
  type BuilderConversationRow,
} from "./_getRef";

/**
 * Lists the signed-in creator's builder conversations on one target
 * (a ruleset or a playset), most recently updated first. The access
 * rules decide which rows arrive: the target's creator sees their own
 * conversations, while another signed-in user sees none. A failed
 * read rejects rather than reading as an empty list.
 */
export const listBuilderConversations = createApiFunction<
  BuilderTarget,
  BuilderConversationWithId[]
>(async (params) => {
  const target = targetColumnsOf(params);
  const column = target.ruleset_id ? "ruleset_id" : "playset_id";
  const value = target.ruleset_id ?? target.playset_id;
  const { data, error } = await getSupabaseClient()
    .from(BUILDER_CONVERSATIONS_TABLE)
    .select("*")
    .eq(column, value)
    .order("updated_at", { ascending: false });
  if (error) {
    throw error;
  }
  return ((data ?? []) as unknown as BuilderConversationRow[]).map((row) => ({
    id: row.id,
    rulesetId: row.ruleset_id,
    playsetId: row.playset_id,
    ownerId: row.owner_id,
    ...conversationRowToDocument(row),
  }));
}, "Failed to read builder conversations.");
