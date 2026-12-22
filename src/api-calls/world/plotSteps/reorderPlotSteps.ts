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
 * write; the database enforces it. Reordering keeps every step
 * and changes only positions, so the given order must name every
 * step the world holds, each once: every id the world holds is
 * read before the first write, and a list that omits a step,
 * names another world's step or repeats one fails the reorder
 * before anything moves; the writes themselves then apply in
 * order, one row at a time.
 */
export const reorderPlotSteps = createApiFunction<Params, void>(
  async (params) => {
    const { worldId, orderedPlotStepIds } = params;
    const client = getSupabaseClient();
    const { data: held, error: readError } = await client
      .from(WORLD_PLOT_STEPS_TABLE)
      .select("id")
      .eq("world_id", worldId);
    const heldIds = new Set((held ?? []).map((row) => row.id));
    const namesEveryStep =
      held !== null &&
      !readError &&
      new Set(orderedPlotStepIds).size === orderedPlotStepIds.length &&
      orderedPlotStepIds.length === heldIds.size &&
      orderedPlotStepIds.every((id) => heldIds.has(id));
    if (!namesEveryStep) {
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
