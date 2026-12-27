import { getSupabaseClient } from "config/supabase.config";
import { Unsubscribe } from "api-calls/helpers.type";
import {
  broadcastRowsBinding,
  listenToRowsDeferred,
} from "api-calls/realtime/listenToRows";
import {
  campaignGmTopic,
  campaignIdsForWorld,
} from "api-calls/realtime/sharedTopics";
import { PlotStep } from "types/PlotStep.type";
import {
  WORLD_PLOT_STEPS_TABLE,
  constructWorldPlotStepsChannelName,
  plotStepRowToDocument,
  type PlotStepRow,
} from "./_getRef";

/**
 * Follows every plot step in a world. Plot steps are GM-only end to
 * end: rows ride the campaigns' GM-only broadcast topics
 * (`campaign-gm:<cid>:world`, joined only by campaign GMs -- a
 * player's join is denied by realtime auth, and the binding is
 * optional so that denial stays silent), and the database filters
 * the fetch to world GMs. A step never travels over
 * postgres_changes: policies do not filter DELETEs there, so a
 * player would learn the id of every deleted step. A world with
 * no linked campaign has no topic; the listener's fetch and
 * periodic reconcile keep the owner's rows current.
 *
 * `onFetched` runs after every successful read, an empty one
 * included (#685): the slice clears a stale load error there, and
 * the first call lands only once the topic join has succeeded or
 * been refused -- the signal the live player probe waits for
 * before the owner's insert.
 */
export function listenToPlotSteps(
  worldId: string,
  updatePlotStep: (plotStepId: string, plotStep: PlotStep) => void,
  removePlotStep: (plotStepId: string) => void,
  onError: (error: unknown) => void,
  onFetched?: () => void
): Unsubscribe {
  const client = getSupabaseClient();
  let previousIds = new Set<string>();

  return listenToRowsDeferred<PlotStepRow>(
    async () => ({
      client,
      channelName: constructWorldPlotStepsChannelName(worldId),
      bindings: [
        ...(await campaignIdsForWorld(client, worldId)).map((campaignId) =>
          broadcastRowsBinding<PlotStepRow>({
            topic: campaignGmTopic(campaignId, "world"),
            optional: true,
            table: WORLD_PLOT_STEPS_TABLE,
            getKey: (row) => row.id,
          })
        ),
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
        onFetched?.();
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
    }),
    onError
  );
}
