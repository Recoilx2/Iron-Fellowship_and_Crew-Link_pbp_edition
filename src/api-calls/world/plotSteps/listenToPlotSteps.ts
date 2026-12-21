import { getSupabaseClient } from "config/supabase.config";
import { Unsubscribe } from "api-calls/helpers.type";
import { listenToRows } from "api-calls/realtime/listenToRows";
import { PlotStep } from "types/PlotStep.type";
import {
  WORLD_PLOT_STEPS_TABLE,
  constructWorldPlotStepsChannelName,
  constructWorldPlotStepsFilter,
  plotStepPayloadToChange,
  plotStepRowToDocument,
  type PlotStepRow,
} from "./_getRef";

/**
 * Follows every plot step in a world. Plot steps are GM-only end to
 * end: the rows ride postgres_changes and the database filters them,
 * so world GMs receive every step (a tick by one shows to the
 * others) and players receive none at all.
 */
export function listenToPlotSteps(
  worldId: string,
  updatePlotStep: (plotStepId: string, plotStep: PlotStep) => void,
  removePlotStep: (plotStepId: string) => void,
  onError: (error: unknown) => void
): Unsubscribe {
  const client = getSupabaseClient();
  let previousIds = new Set<string>();

  return listenToRows<PlotStepRow>({
    client,
    channelName: constructWorldPlotStepsChannelName(worldId),
    bindings: [
      {
        type: "postgres_changes",
        table: WORLD_PLOT_STEPS_TABLE,
        filter: constructWorldPlotStepsFilter(worldId),
        toChange: plotStepPayloadToChange,
      },
    ],
    fetchRows: async () => {
      const { data, error } = await client
        .from(WORLD_PLOT_STEPS_TABLE)
        .select("*")
        .eq("world_id", worldId)
        .order("sort_order", { ascending: true })
        .order("created_at", { ascending: true });
      if (error) {
        throw error;
      }
      return (data ?? []) as unknown as PlotStepRow[];
    },
    getKey: (row: PlotStepRow) => row.id,
    getUpdatedAt: (row: PlotStepRow) => row.updated_at,
    onRows: (rows: PlotStepRow[]) => {
      const seen = new Set<string>();
      for (const row of rows) {
        seen.add(row.id);
        updatePlotStep(row.id, plotStepRowToDocument(row));
      }
      for (const id of previousIds) {
        if (!seen.has(id)) {
          removePlotStep(id);
        }
      }
      previousIds = seen;
    },
    onError,
  });
}
