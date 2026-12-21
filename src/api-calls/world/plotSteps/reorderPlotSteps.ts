import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { WORLD_PLOT_STEPS_TABLE } from "./_getRef";

interface Params {
  worldId: string;
  orderedPlotStepIds: string[];
}

/**
 * Sets each step's sort_order from its place in the given order:
 * the first id gets 0, the next 1, and so on. Only world GMs may
 * write; the database enforces it. Every id is checked against the
 * world before the first write, so a step from another world (or a
 * truncated list) fails the reorder before anything moves; the
 * writes themselves then apply in order, one row at a time.
 */
export const reorderPlotSteps = createApiFunction<Params, void>(
  async (params) => {
    const { worldId, orderedPlotStepIds } = params;
    const client = getSupabaseClient();
    const { data: found, error: readError } = await client
      .from(WORLD_PLOT_STEPS_TABLE)
      .select("id")
      .eq("world_id", worldId)
      .in("id", orderedPlotStepIds);
    if (
      readError ||
      !found ||
      found.length !== orderedPlotStepIds.length
    ) {
      throw readError ?? new Error("Failed to reorder plot steps.");
    }
    for (const [index, plotStepId] of orderedPlotStepIds.entries()) {
      const { data: updated, error } = await client
        .from(WORLD_PLOT_STEPS_TABLE)
        .update({ sort_order: index })
        .eq("id", plotStepId)
        .eq("world_id", worldId)
        .select("id");
      if (error || !updated || updated.length === 0) {
        throw error ?? new Error("Failed to reorder plot steps.");
      }
    }
  },
  "Failed to reorder plot steps."
);
