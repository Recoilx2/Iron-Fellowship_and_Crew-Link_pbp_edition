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
import { sceneKindDefinition } from "api-calls/playsets/adventureKinds/sceneKind";
import { isRecord } from "functions/isRecord";
import { isStringArray } from "functions/isStringArray";

/**
 * The world scenes a GM follows live (#826): ADR 0002's third piece for
 * the scene kind — the client binding. The table and its columns come
 * from the kind definition, so a world scene is read the same way on
 * every screen (its play state included: status, outcome, the outcome
 * note and when the status changed), and the family (`scenes`) is the
 * one the chapters migration registered: GMs only, full rows on the GM
 * topics and key-only deletes, never a shared topic. A player's listener
 * is never started (#826's store slices gate it), so no player ever
 * joins a GM topic or reads the GM-only table. The listener fetches once
 * on subscribe, applies every later change at once, and the shared
 * reconcile timer fills any gap.
 */

/** A world scene's play state (#819): what the group is playing now. */
export type WorldSceneStatus = "upcoming" | "in_play" | "done";

/** How a world scene turned out (#819): one way, or not yet. */
export type WorldSceneOutcome = "none" | "win" | "lose" | "skip";

/** One row of a world's scenes table (#819, kind definition #822). */
export interface WorldSceneRow {
  id: string;
  world_id: string;
  chapter_id: string;
  sort_order: number;
  title: string;
  opening: string;
  stakes: string;
  intent: string;
  win_outcome: string;
  lose_outcome: string;
  skip_outcome: string;
  notes: string;
  npc_ids: string[];
  place_ids: string[];
  handout_ids: string[];
  threat_ids: string[];
  picture_ids: string[];
  passage_book: string | null;
  passage_section: string | null;
  status: WorldSceneStatus;
  outcome: WorldSceneOutcome;
  outcome_note: string;
  status_changed_at: string;
  created_at: string;
  updated_at: string;
}

function isKeyOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

/** Reads one world scene row, or undefined when it is not shaped like one. */
export function readWorldSceneRow(value: unknown): WorldSceneRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    id,
    world_id,
    chapter_id,
    sort_order,
    title,
    opening,
    stakes,
    intent,
    win_outcome,
    lose_outcome,
    skip_outcome,
    notes,
    npc_ids,
    place_ids,
    handout_ids,
    threat_ids,
    picture_ids,
    passage_book,
    passage_section,
    status,
    outcome,
    outcome_note,
    status_changed_at,
    created_at,
    updated_at,
  } = value;
  if (
    typeof id !== "string" ||
    typeof world_id !== "string" ||
    typeof chapter_id !== "string" ||
    typeof sort_order !== "number" ||
    typeof title !== "string" ||
    typeof opening !== "string" ||
    typeof stakes !== "string" ||
    typeof intent !== "string" ||
    typeof win_outcome !== "string" ||
    typeof lose_outcome !== "string" ||
    typeof skip_outcome !== "string" ||
    typeof notes !== "string" ||
    !isStringArray(npc_ids) ||
    !isStringArray(place_ids) ||
    !isStringArray(handout_ids) ||
    !isStringArray(threat_ids) ||
    !isStringArray(picture_ids) ||
    !isKeyOrNull(passage_book) ||
    !isKeyOrNull(passage_section) ||
    (status !== "upcoming" && status !== "in_play" && status !== "done") ||
    (outcome !== "none" &&
      outcome !== "win" &&
      outcome !== "lose" &&
      outcome !== "skip") ||
    typeof outcome_note !== "string" ||
    typeof status_changed_at !== "string" ||
    typeof created_at !== "string" ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return {
    id,
    world_id,
    chapter_id,
    sort_order,
    title,
    opening,
    stakes,
    intent,
    win_outcome,
    lose_outcome,
    skip_outcome,
    notes,
    npc_ids,
    place_ids,
    handout_ids,
    threat_ids,
    picture_ids,
    passage_book,
    passage_section,
    status,
    outcome,
    outcome_note,
    status_changed_at,
    created_at,
    updated_at,
  };
}

export function constructWorldScenesChannelName(worldId: string): string {
  return `world-scenes:${worldId}`;
}

/**
 * Follows every scene of one world and calls `onChange` with the full
 * list on the first fetch and every later change: a co-GM's new scene,
 * a scene's edit and a scene's delete show at once. `isGM` binds the
 * GM-only topics the family publishes on, so it is true whenever this
 * listener runs.
 */
export function listenToWorldScenes(
  worldId: string,
  onChange: (scenes: WorldSceneRow[]) => void,
  onError?: (error: unknown) => void,
  isGM = false
): Unsubscribe {
  const client = getSupabaseClient();

  return listenToRowsDeferred<WorldSceneRow>(
    async () => ({
      client,
      channelName: constructWorldScenesChannelName(worldId),
      bindings: [
        ...(await campaignIdsForWorld(client, worldId)).flatMap(
          (campaignId) =>
            campaignBroadcastBindings<WorldSceneRow>(
              campaignId,
              "scenes",
              () =>
                broadcastRowsBinding<WorldSceneRow>({
                  table: sceneKindDefinition.worldTable,
                  getKey: (row) => row.id,
                }),
              isGM
            )
        ),
      ],
      fetchRows: async () => {
        const { data, error } = await client
          .from(sceneKindDefinition.worldTable)
          .select(sceneKindDefinition.worldColumns)
          .eq("world_id", worldId)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true });
        if (error) {
          throw error;
        }
        return ((data ?? []) as unknown[])
          .map(readWorldSceneRow)
          .filter((row): row is WorldSceneRow => row !== undefined);
      },
      getKey: (row: WorldSceneRow) => row.id,
      getUpdatedAt: (row: WorldSceneRow) => row.updated_at,
      onRows: (rows: WorldSceneRow[]) => {
        onChange([...rows].sort(compareScenes));
      },
      onError,
    }),
    onError
  );
}

/**
 * Scenes by their own order: the stored order, then the older one first,
 * then the id. The story order a GM reads folds their chapters in on top
 * of this (see `sortedScenes`), which needs the loaded chapters too.
 */
export function compareScenes(a: WorldSceneRow, b: WorldSceneRow) {
  if (a.sort_order !== b.sort_order) {
    return a.sort_order - b.sort_order;
  }
  const created = a.created_at.localeCompare(b.created_at);
  if (created !== 0) {
    return created;
  }
  return a.id.localeCompare(b.id);
}
