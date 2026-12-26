import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { PlotStep } from "types/PlotStep.type";
import { WORLD_PLOT_STEPS_TABLE } from "./_getRef";

export type NewPlotStep = Partial<
  Pick<PlotStep, "title" | "summary" | "details" | "sortOrder" | "done">
>;

interface Params {
  worldId: string;
  step?: NewPlotStep;
}

/**
 * Adds one plot step to a world. Only world GMs may write; the
 * database enforces it. The copy-from-playset ticket fills steps
 * through this same call.
 */
export const createPlotStep = createApiFunction<Params, string>(
  async (params) => {
    const { worldId, step } = params;
    const { data, error } = await getSupabaseClient()
      .from(WORLD_PLOT_STEPS_TABLE)
      .insert({
        world_id: worldId,
        title: step?.title ?? "",
        summary: step?.summary ?? "",
        details: step?.details ?? "",
        sort_order: step?.sortOrder ?? 0,
        done: step?.done ?? false,
      })
      .select("id")
      .single();
    if (error || !data) {
      throw error ?? new Error("Failed to create a plot step.");
    }
    return (data as { id: string }).id;
  },
  "Failed to create a plot step."
);
