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
import { chapterKindDefinition } from "api-calls/playsets/adventureKinds/chapterKind";
import { isRecord } from "functions/isRecord";

/**
 * The world chapters a GM follows live (#826): ADR 0002's third piece for
 * the chapter kind — the client binding. The table and its columns come
 * from the kind definition, so a world chapter is read the same way on
 * every screen, and the family (`chapters`) is the one the chapters
 * migration registered: GMs only, full rows on the GM topics and
 * key-only deletes, never a shared topic. A player's listener is never
 * started (#826's store slices gate it), so no player ever joins a GM
 * topic or reads the GM-only table. The listener fetches once on
 * subscribe, applies every later change at once, and the shared
 * reconcile timer fills any gap.
 */

/** One row of a world's chapters table (#819, kind definition #822). */
export interface WorldChapterRow {
  id: string;
  world_id: string;
  title: string;
  /** The chapter's Markdown summary; GM only. */
  summary: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

/** Reads one world chapter row, or undefined when it is not shaped like one. */
export function readWorldChapterRow(
  value: unknown
): WorldChapterRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { id, world_id, title, summary, sort_order, created_at, updated_at } =
    value;
  if (
    typeof id !== "string" ||
    typeof world_id !== "string" ||
    typeof title !== "string" ||
    typeof summary !== "string" ||
    typeof sort_order !== "number" ||
    typeof created_at !== "string" ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return { id, world_id, title, summary, sort_order, created_at, updated_at };
}

export function constructWorldChaptersChannelName(worldId: string): string {
  return `world-chapters:${worldId}`;
}

/**
 * Follows every chapter of one world and calls `onChange` with the full
 * list on the first fetch and every later change: rows added, renamed
 * and deleted show at once. `isGM` binds the GM-only topics the family
 * publishes on, so it is true whenever this listener runs.
 */
export function listenToWorldChapters(
  worldId: string,
  onChange: (chapters: WorldChapterRow[]) => void,
  onError?: (error: unknown) => void,
  isGM = false
): Unsubscribe {
  const client = getSupabaseClient();

  return listenToRowsDeferred<WorldChapterRow>(
    async () => ({
      client,
      channelName: constructWorldChaptersChannelName(worldId),
      bindings: [
        ...(await campaignIdsForWorld(client, worldId)).flatMap(
          (campaignId) =>
            campaignBroadcastBindings<WorldChapterRow>(
              campaignId,
              "chapters",
              () =>
                broadcastRowsBinding<WorldChapterRow>({
                  table: chapterKindDefinition.worldTable,
                  getKey: (row) => row.id,
                }),
              isGM
            )
        ),
      ],
      fetchRows: async () => {
        const { data, error } = await client
          .from(chapterKindDefinition.worldTable)
          .select(chapterKindDefinition.worldColumns)
          .eq("world_id", worldId)
          .order("sort_order", { ascending: true })
          .order("created_at", { ascending: true });
        if (error) {
          throw error;
        }
        return ((data ?? []) as unknown[])
          .map(readWorldChapterRow)
          .filter((row): row is WorldChapterRow => row !== undefined);
      },
      getKey: (row: WorldChapterRow) => row.id,
      getUpdatedAt: (row: WorldChapterRow) => row.updated_at,
      onRows: (rows: WorldChapterRow[]) => {
        onChange([...rows].sort(compareChapters));
      },
      onError,
    }),
    onError
  );
}

/**
 * Chapters in the order the story lists them: the stored order, then the
 * older one first, then the id, so chapters seeded with one order still
 * list stably.
 */
export function compareChapters(a: WorldChapterRow, b: WorldChapterRow) {
  if (a.sort_order !== b.sort_order) {
    return a.sort_order - b.sort_order;
  }
  const created = a.created_at.localeCompare(b.created_at);
  if (created !== 0) {
    return created;
  }
  return a.id.localeCompare(b.id);
}
