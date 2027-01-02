import { getSupabaseClient } from "config/supabase.config";
import type { Unsubscribe } from "api-calls/helpers.type";
import {
  broadcastRowsBinding,
  listenToRowsDeferred,
} from "api-calls/realtime/listenToRows";
import {
  campaignGmTopic,
  campaignIdsForWorld,
} from "api-calls/realtime/sharedTopics";
import {
  threatKindDefinition,
  type PlaysetThreatGMDetailsTableRow,
} from "api-calls/playsets/adventureKinds/threatKind";

/**
 * The world threats' GM details a world GM follows live (#880): the goal,
 * what happens when the menace track fills and the GM's notes, one row
 * per threat. The table and its columns come from the kind definition,
 * and the family (`world`) is the one the threats migration registered:
 * GM only, full rows on the GM topics and key-only deletes. Only a world
 * GM starts this listener (the store's hook gates it), so no player ever
 * joins a GM topic or reads the GM-only table.
 */

/** A world threat's GM details: the adventure row's shape, column for column. */
export type WorldThreatGMDetailsRow = PlaysetThreatGMDetailsTableRow;

export function constructWorldThreatGMDetailsChannelName(
  worldId: string
): string {
  return `world-threat-gm-details:${worldId}`;
}

/**
 * Follows the GM details of one world's threats and calls `onChange` with
 * the full list on the first fetch and every later change: a details row
 * added, edited or dropped with its threat shows at once.
 */
export function listenToWorldThreatGMDetails(
  worldId: string,
  onChange: (details: WorldThreatGMDetailsRow[]) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  const client = getSupabaseClient();

  return listenToRowsDeferred<WorldThreatGMDetailsRow>(
    async () => ({
      client,
      channelName: constructWorldThreatGMDetailsChannelName(worldId),
      bindings: [
        ...(await campaignIdsForWorld(client, worldId)).map((campaignId) =>
          broadcastRowsBinding<WorldThreatGMDetailsRow>({
            topic: campaignGmTopic(campaignId, "world"),
            optional: true,
            table: threatKindDefinition.worldGMDetailsTable,
            getKey: (row) => row.threat_id,
          })
        ),
      ],
      fetchRows: async () => {
        // The details table carries no world id of its own: the join
        // filters by the threat's world, and the threat rows' access rules
        // decide which details the reader may see with it.
        const { data, error } = await client
          .from(threatKindDefinition.worldGMDetailsTable)
          .select(
            `${threatKindDefinition.worldGMDetailsColumns}, ${threatKindDefinition.worldTable}!inner(world_id)`
          )
          .eq(`${threatKindDefinition.worldTable}.world_id`, worldId);
        if (error) {
          throw error;
        }
        return ((data ?? []) as unknown[])
          .map(threatKindDefinition.readGMDetailsRow)
          .filter((row): row is WorldThreatGMDetailsRow => row !== undefined);
      },
      getKey: (row: WorldThreatGMDetailsRow) => row.threat_id,
      getUpdatedAt: (row: WorldThreatGMDetailsRow) => row.updated_at,
      onRows: onChange,
      onError,
    }),
    onError
  );
}
