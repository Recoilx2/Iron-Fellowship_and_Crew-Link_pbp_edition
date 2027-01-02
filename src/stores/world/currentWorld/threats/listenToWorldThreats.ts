import { getSupabaseClient } from "config/supabase.config";
import type { Unsubscribe } from "api-calls/helpers.type";
import {
  broadcastRowsBinding,
  listenToRowsDeferred,
} from "api-calls/realtime/listenToRows";
import {
  campaignBroadcastBindings,
  campaignIdsForWorld,
} from "api-calls/realtime/sharedTopics";
import { threatKindDefinition } from "api-calls/playsets/adventureKinds/threatKind";
import { isRecord } from "functions/isRecord";
import { isStringArray } from "functions/isStringArray";

/**
 * The world threats a viewer follows live (#880): ADR 0002's third piece
 * for the threat kind — the client binding. The table and its columns
 * come from the kind definition, so a world threat is read the same way
 * on every screen (its menace track and play status included), and the
 * family (`threats`) is the one the threats migration registered: a
 * revealed threat publishes to the shared topic, every row to the GM
 * topics, and a threat hidden again leaves the shared topic at once by
 * key. A player's listener binds the shared topic alone and reads what
 * row-level security gives them — revealed rows only. The listener
 * fetches once on subscribe, applies every later change at once, and the
 * shared reconcile timer fills any gap.
 */

/** The threat ranks, the NPC ranks: each fills the 40-tick track by its own amount. */
export type WorldThreatRank =
  | "troublesome"
  | "dangerous"
  | "formidable"
  | "extreme"
  | "epic";

/** A world threat's standing (#817): active until the players defeat it or its goal happens. */
export type WorldThreatStatus = "active" | "defeated" | "goal_achieved";

/** One row of a world's threats table (#817, kind definition #822). */
export interface WorldThreatRow {
  id: string;
  world_id: string;
  name: string;
  rank: WorldThreatRank;
  /** The menace track's ticks so far, 0 to 40. */
  menace_ticks: number;
  /** What players see if the GM reveals the threat; its GM details live elsewhere. */
  description: string;
  picture_ids: string[];
  /** False until a GM reveals the threat. */
  shared_with_players: boolean;
  sort_order: number;
  status: WorldThreatStatus;
  created_at: string;
  updated_at: string;
}

function isWorldThreatRank(value: unknown): value is WorldThreatRank {
  return (
    value === "troublesome" ||
    value === "dangerous" ||
    value === "formidable" ||
    value === "extreme" ||
    value === "epic"
  );
}

function isWorldThreatStatus(value: unknown): value is WorldThreatStatus {
  return (
    value === "active" || value === "defeated" || value === "goal_achieved"
  );
}

/** Reads one world threat row, or undefined when it is not shaped like one. */
export function readWorldThreatRow(value: unknown): WorldThreatRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    id,
    world_id,
    name,
    rank,
    menace_ticks,
    description,
    picture_ids,
    shared_with_players,
    sort_order,
    status,
    created_at,
    updated_at,
  } = value;
  if (
    typeof id !== "string" ||
    typeof world_id !== "string" ||
    typeof name !== "string" ||
    !isWorldThreatRank(rank) ||
    typeof menace_ticks !== "number" ||
    typeof description !== "string" ||
    !isStringArray(picture_ids) ||
    typeof shared_with_players !== "boolean" ||
    typeof sort_order !== "number" ||
    !isWorldThreatStatus(status) ||
    typeof created_at !== "string" ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return {
    id,
    world_id,
    name,
    rank,
    menace_ticks,
    description,
    picture_ids,
    shared_with_players,
    sort_order,
    status,
    created_at,
    updated_at,
  };
}

export function constructWorldThreatsChannelName(worldId: string): string {
  return `world-threats:${worldId}`;
}

/**
 * Follows every threat of one world the viewer may read and calls
 * `onChange` with the full list on the first fetch and every later
 * change: a threat added, renamed, marked, revealed, hidden again or
 * deleted shows at once. `isGM` binds the GM-only topics the family
 * publishes on, so a world GM receives every row and a player only the
 * revealed ones, which the shared topic and row-level security both
 * decide.
 */
export function listenToWorldThreats(
  worldId: string,
  onChange: (threats: WorldThreatRow[]) => void,
  onError?: (error: unknown) => void,
  isGM = false
): Unsubscribe {
  const client = getSupabaseClient();

  return listenToRowsDeferred<WorldThreatRow>(
    async () => ({
      client,
      channelName: constructWorldThreatsChannelName(worldId),
      bindings: [
        ...(await campaignIdsForWorld(client, worldId)).flatMap(
          (campaignId) =>
            campaignBroadcastBindings<WorldThreatRow>(
              campaignId,
              "threats",
              () =>
                broadcastRowsBinding<WorldThreatRow>({
                  table: threatKindDefinition.worldTable,
                  getKey: (row) => row.id,
                }),
              isGM
            )
        ),
      ],
      fetchRows: async () => {
        const { data, error } = await client
          .from(threatKindDefinition.worldTable)
          .select(threatKindDefinition.worldColumns)
          .eq("world_id", worldId)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true });
        if (error) {
          throw error;
        }
        return ((data ?? []) as unknown[])
          .map(readWorldThreatRow)
          .filter((row): row is WorldThreatRow => row !== undefined);
      },
      getKey: (row: WorldThreatRow) => row.id,
      getUpdatedAt: (row: WorldThreatRow) => row.updated_at,
      onRows: (rows: WorldThreatRow[]) => {
        onChange([...rows].sort(compareThreats));
      },
      onError,
    }),
    onError
  );
}

/**
 * Threats by their stored order, then the older one first, then the id,
 * so threats seeded with one order still list stably.
 */
export function compareThreats(a: WorldThreatRow, b: WorldThreatRow) {
  if (a.sort_order !== b.sort_order) {
    return a.sort_order - b.sort_order;
  }
  const created = a.created_at.localeCompare(b.created_at);
  if (created !== 0) {
    return created;
  }
  return a.id.localeCompare(b.id);
}
