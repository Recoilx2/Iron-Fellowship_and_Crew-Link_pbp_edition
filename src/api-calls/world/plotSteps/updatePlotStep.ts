import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { PlotStep } from "types/PlotStep.type";
import {
  WORLD_PLOT_STEPS_TABLE,
  plotStepUpdateToColumns,
  type PlotStepRow,
} from "./_getRef";

interface Params {
  worldId: string;
  plotStepId: string;
  plotStep: Partial<PlotStep>;
}

/**
 * Edits one plot step (in practice: ticks it done or not). Only
 * world GMs may write; the database enforces it. Dotted field paths
 * merge over the current row so sibling data is never lost.
 */
export const updatePlotStep = createApiFunction<Params, void>(
  async (params) => {
    const { worldId, plotStepId, plotStep } = params;
    const client = getSupabaseClient();
    const { data, error: readError } = await client
      .from(WORLD_PLOT_STEPS_TABLE)
      .select("*")
      .eq("id", plotStepId)
      .eq("world_id", worldId)
      .single();
    if (readError || !data) {
      throw readError ?? new Error("Failed to update plot step.");
    }
    const columns = plotStepUpdateToColumns(
      data as unknown as PlotStepRow,
      plotStep
    );
    if (Object.keys(columns).length === 0) {
      return;
    }
    const { data: updated, error } = await client
      .from(WORLD_PLOT_STEPS_TABLE)
      .update(columns)
      .eq("id", plotStepId)
      .eq("world_id", worldId)
      .select("id");
    if (error || !updated || updated.length === 0) {
      throw error ?? new Error("Failed to update plot step.");
    }
  },
  "Failed to update plot step."
);
