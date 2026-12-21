import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { TOKENS_TABLE } from "./_getRef";

/**
 * Removes a placed token. Only GMs of the token's campaign may remove
 * tokens; the database enforces it, and a delete matching no readable
 * row fails here instead of passing silently.
 */
export const removeToken = createApiFunction<{ tokenId: string }, void>(
  async (params) => {
    const { data, error } = await getSupabaseClient()
      .from(TOKENS_TABLE)
      .delete()
      .eq("id", params.tokenId)
      .select("id");
    if (error) {
      throw error;
    }
    if (!data || data.length === 0) {
      throw new Error("Failed to remove the token.");
    }
  },
  "Failed to remove the token."
);
