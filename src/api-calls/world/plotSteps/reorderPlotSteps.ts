import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";

interface Params {
  worldId: string;
  orderedPlotStepIds: string[];
}

/**
 * Sets each step's sort_order from its place in the given order:
 * the first id gets 0, the next 1, and so on. Only world GMs may
 * write; the database enforces it. Reordering keeps every step
 * and changes only positions, so the given order must name every
 * step the world holds, each once. The whole reorder runs as one
 * database call (#684): a list that omits a step, names another
 * world's step or repeats one fails before anything moves, and any
 * error rolls back every position, so steps never clash.
 */
export const reorderPlotSteps = createApiFunction<Params, void>(
  async (params) => {
    const { worldId, orderedPlotStepIds } = params;
    const { error } = await getSupabaseClient().rpc(
      "reorder_world_plot_steps",
      {
        p_world_id: worldId,
        p_ordered_ids: orderedPlotStepIds,
      }
    );
    if (error) {
      throw error;
    }
  },
  "Failed to reorder plot steps."
);
