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
 * write; the database enforces it, and a step outside the world
 * matches no row and fails the whole reorder.
 */
export const reorderPlotSteps = createApiFunction<Params, void>(
  async (params) => {
    const { worldId, orderedPlotStepIds } = params;
    const client = getSupabaseClient();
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
