import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { WORLD_PLOT_STEPS_TABLE } from "./_getRef";

interface Params {
  worldId: string;
  plotStepId: string;
}

/**
 * Deletes one plot step. Only world GMs may delete; the database
 * enforces it.
 */
export const deletePlotStep = createApiFunction<Params, void>(
  async (params) => {
    const { worldId, plotStepId } = params;
    const { error } = await getSupabaseClient()
      .from(WORLD_PLOT_STEPS_TABLE)
      .delete()
      .eq("id", plotStepId)
      .eq("world_id", worldId);
    if (error) {
      throw error;
    }
  },
  "Failed to delete plot step."
);
