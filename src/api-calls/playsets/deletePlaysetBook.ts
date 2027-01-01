import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";

/**
 * Deletes one source book of an adventure (#848, spec #708) after the
 * creator confirmed it: its sections go with it through the cascade the
 * book table declares, so a deleted book leaves nothing behind.
 * Row-level security refuses anyone but the adventure's creator, and a
 * book that is not there (or not the caller's) comes back as no row,
 * which fails with the not-found message; a failed call shows the
 * generic message with its "ref:".
 */
export const deletePlaysetBook = createApiFunction<{ bookId: string }, void>(
  async (params) => {
    const { data, error } = await getSupabaseClient()
      .from("playset_books")
      .delete()
      .eq("id", params.bookId)
      .select("id");
    if (error) {
      throw error;
    }
    if (!data || data.length === 0) {
      throw new Error("That source book was not found.");
    }
  },
  "Failed to delete the source book."
);
