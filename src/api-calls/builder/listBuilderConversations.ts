import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import type { BuilderConversationWithId } from "./_builder.type";
import {
  BUILDER_CONVERSATIONS_TABLE,
  conversationRowToDocument,
  type BuilderConversationRow,
} from "./_getRef";

/**
 * Lists the signed-in creator's builder conversations on one ruleset,
 * most recently updated first. The access rules decide which rows
 * arrive: the ruleset's creator sees their own conversations, while
 * another signed-in user sees none. A failed read rejects rather than
 * reading as an empty list.
 */
export const listBuilderConversations = createApiFunction<
  { rulesetId: string },
  BuilderConversationWithId[]
>(async (params) => {
  const { rulesetId } = params;
  if (!rulesetId || rulesetId.trim().length === 0) {
    throw new Error("A ruleset is required to list conversations.");
  }
  const { data, error } = await getSupabaseClient()
    .from(BUILDER_CONVERSATIONS_TABLE)
    .select("*")
    .eq("ruleset_id", rulesetId)
    .order("updated_at", { ascending: false });
  if (error) {
    throw error;
  }
  return ((data ?? []) as unknown as BuilderConversationRow[]).map((row) => ({
    id: row.id,
    rulesetId: row.ruleset_id,
    ownerId: row.owner_id,
    ...conversationRowToDocument(row),
  }));
}, "Failed to read builder conversations.");
