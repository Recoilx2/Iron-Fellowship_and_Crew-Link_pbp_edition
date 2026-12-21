import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { isRecord } from "functions/isRecord";
import type { Unsubscribe } from "api-calls/helpers.type";
import {
  broadcastRowsBinding,
  listenToRowsDeferred,
} from "api-calls/realtime/listenToRows";
import {
  campaignBroadcastBindings,
  campaignIdsForWorld,
} from "api-calls/realtime/sharedTopics";
import {
  checkRanges,
  type RandomTableRow,
} from "../../../supabase/functions/shared/randomTableRanges";

/**
 * The world random tables API (#390): lists, creates, updates and
 * deletes one world's random tables, and follows the tables a viewer
 * may read live. This module stands alone like the playset random
 * tables (#366) because a random table has no notes, GM details or
 * stored images, and it mirrors that shape column for column --
 * name, sharing flag, die size (null is the default d100) and the
 * ordered rows as a JSON array -- so copying a playset into a world
 * (a later ticket) is a straight copy.
 *
 * Every insert and update runs the shared range check
 * before anything is written, and a failing table is refused with
 * the problem named; the database does not check ranges (#483).
 * Row-level security follows the world's other items: world GMs
 * read and write every table, a viewer in a linked campaign reads
 * only shared ones, and a non-member reads none.
 */

export const WORLD_RANDOM_TABLES_TABLE = "world_random_tables";

export const WORLD_RANDOM_TABLE_COLUMNS =
  "id,world_id,name,shared_with_players,die_size,rows,created_at,updated_at";

/** One row of the world_random_tables table (#390). */
export interface WorldRandomTableRow {
  id: string;
  world_id: string;
  name: string;
  shared_with_players: boolean;
  die_size: number | null;
  rows: RandomTableRow[];
  created_at: string;
  updated_at: string;
}

/**
 * The writable random table fields, in the app's camelCase. A field
 * left undefined is not sent; a null die size clears back to the
 * default d100.
 */
export interface WorldRandomTableInput {
  name?: string;
  sharedWithPlayers?: boolean;
  dieSize?: number | null;
  rows?: RandomTableRow[];
}

export function constructWorldRandomTablesChannelName(
  worldId: string
): string {
  return `world-random-tables:${worldId}`;
}

function isNumberOrNull(value: unknown): value is number | null {
  return value === null || typeof value === "number";
}

function isRandomTableRows(value: unknown): value is RandomTableRow[] {
  return (
    Array.isArray(value) &&
    value.every(
      (item) =>
        isRecord(item) &&
        typeof item.low === "number" &&
        typeof item.high === "number" &&
        typeof item.result === "string"
    )
  );
}

/** Reads one world_random_tables row, or undefined when it is not shaped like one. */
export function readWorldRandomTableRow(
  value: unknown
): WorldRandomTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    id,
    world_id,
    name,
    shared_with_players,
    die_size,
    rows,
    created_at,
    updated_at,
  } = value;
  if (
    typeof id !== "string" ||
    typeof world_id !== "string" ||
    typeof name !== "string" ||
    typeof shared_with_players !== "boolean" ||
    !isNumberOrNull(die_size) ||
    !isRandomTableRows(rows) ||
    typeof created_at !== "string" ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return {
    id,
    world_id,
    name,
    shared_with_players,
    die_size,
    rows,
    created_at,
    updated_at,
  };
}

const worldRandomTableFieldToColumn: Record<
  keyof WorldRandomTableInput,
  string
> = {
  name: "name",
  sharedWithPlayers: "shared_with_players",
  dieSize: "die_size",
  rows: "rows",
};

/** The random table columns one input names; fields left undefined stay unsent. */
export function worldRandomTableInputToColumns(
  input: WorldRandomTableInput
): Record<string, unknown> {
  const columns: Record<string, unknown> = {};
  for (const [field, column] of Object.entries(
    worldRandomTableFieldToColumn
  )) {
    const value = (input as Record<string, unknown>)[field];
    if (value !== undefined) {
      columns[column] = value;
    }
  }
  return columns;
}

function refuseBadRanges(input: {
  dieSize?: number | null;
  rows?: readonly { low: number; high: number; result: string }[];
}): void {
  const check = checkRanges({
    dieSize: input.dieSize,
    rows: input.rows ?? [],
  });
  if ("problem" in check) {
    throw new Error(`Random table ranges are invalid: ${check.problem}`);
  }
}

/**
 * Every random table of one world the caller may read (#390), oldest
 * first. Row-level security is what filters them: world GMs read
 * every table, a viewer in a linked campaign only the shared ones,
 * and a non-member an empty list. A failed read rejects: callers
 * must not mistake a failure for none.
 */
export async function listWorldRandomTables(params: {
  worldId: string;
}): Promise<WorldRandomTableRow[]> {
  const { data, error } = await getSupabaseClient()
    .from(WORLD_RANDOM_TABLES_TABLE)
    .select(WORLD_RANDOM_TABLE_COLUMNS)
    .eq("world_id", params.worldId)
    .order("created_at", { ascending: true });
  if (error) {
    throw new Error(
      `${WORLD_RANDOM_TABLES_TABLE} request failed: ${error.message}`
    );
  }
  return (data ?? [])
    .map(readWorldRandomTableRow)
    .filter((row): row is WorldRandomTableRow => row !== undefined);
}

/**
 * Adds one random table (#390) to a world the caller GMs and returns
 * its row. The ranges are checked first: a table with a gap or
 * overlap, or running past its die size (a d100 when none is set),
 * is refused with the problem named and nothing is written. Any
 * other failure throws and takes the usual generic message.
 */
export const createWorldRandomTable = createApiFunction<
  { worldId: string } & WorldRandomTableInput,
  WorldRandomTableRow
>(async (params) => {
  const { worldId, ...input } = params;
  const name = input.name?.trim() ?? "";
  if (!name) {
    throw new Error("A world random table needs a name.");
  }
  refuseBadRanges(input);
  const columns = worldRandomTableInputToColumns({ ...input, name });
  const { data, error } = await getSupabaseClient()
    .from(WORLD_RANDOM_TABLES_TABLE)
    .insert({ world_id: worldId, ...columns })
    .select(WORLD_RANDOM_TABLE_COLUMNS)
    .single();
  if (error) {
    throw error;
  }
  const row = readWorldRandomTableRow(data);
  if (!row) {
    throw new Error("Failed to create world random table.");
  }
  return row;
}, "Failed to create world random table.");

/**
 * Updates one random table (#390) and returns the row as it now
 * stands. Only the fields given are sent; a name is trimmed and must
 * not be blank. An update that changes the die size or the rows runs
 * the range check over the table as it would stand -- fetching the
 * current row first when only one half is given -- and refuses a
 * failing table with the problem named, writing nothing. Row-level
 * security allows the update only for world GMs.
 */
export const updateWorldRandomTable = createApiFunction<
  { randomTableId: string } & WorldRandomTableInput,
  WorldRandomTableRow
>(async (params) => {
  const { randomTableId, ...input } = params;
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) {
      throw new Error("A world random table needs a name.");
    }
    input.name = name;
  }
  if (input.rows !== undefined || input.dieSize !== undefined) {
    let dieSize = input.dieSize;
    let rows = input.rows;
    if (rows === undefined || dieSize === undefined) {
      const { data, error } = await getSupabaseClient()
        .from(WORLD_RANDOM_TABLES_TABLE)
        .select(WORLD_RANDOM_TABLE_COLUMNS)
        .eq("id", randomTableId)
        .maybeSingle();
      if (error) {
        throw error;
      }
      const current = readWorldRandomTableRow(data);
      if (!current) {
        throw new Error("World random table not found");
      }
      // Only an undefined half comes from the stored row: an explicit
      // null die size means the default d100 and must be checked as such.
      if (dieSize === undefined) {
        dieSize = current.die_size;
      }
      if (rows === undefined) {
        rows = current.rows;
      }
    }
    refuseBadRanges({ dieSize, rows });
  }
  const columns = worldRandomTableInputToColumns(input);
  if (Object.keys(columns).length === 0) {
    throw new Error("Nothing to update on the world random table.");
  }
  const { data, error } = await getSupabaseClient()
    .from(WORLD_RANDOM_TABLES_TABLE)
    .update(columns)
    .eq("id", randomTableId)
    .select(WORLD_RANDOM_TABLE_COLUMNS)
    .single();
  if (error) {
    throw error;
  }
  const row = readWorldRandomTableRow(data);
  if (!row) {
    throw new Error("Failed to update world random table.");
  }
  return row;
}, "Failed to update world random table.");

/**
 * Deletes one random table (#390) of a world the caller GMs. A
 * random table has no stored images, notes or GM details to take
 * with it, so the row goes alone. Row-level security refuses anyone
 * else's row (no row comes back), which fails with the usual
 * generic message.
 */
export const deleteWorldRandomTable = createApiFunction<
  { randomTableId: string },
  void
>(async (params) => {
  const { data, error } = await getSupabaseClient()
    .from(WORLD_RANDOM_TABLES_TABLE)
    .delete()
    .eq("id", params.randomTableId)
    .select("id");
  if (error) {
    throw error;
  }
  if (!data || data.length === 0) {
    throw new Error("World random table not found");
  }
}, "Failed to delete world random table.");

/**
 * Follows every random table in a world the viewer may read (#390)
 * and calls `onChange` with the full readable list, oldest first,
 * on the first fetch and every later change. Rows ride the linked
 * campaigns' broadcast topics like the other world items: shared
 * rows on `campaign-shared:<cid>:world_random_tables`, every other
 * row on the GM topic (joined optionally, so a player's denied join
 * stays silent while a GM hears unshared changes live), and the
 * database filters the fetch -- world GMs receive all tables,
 * viewers in a linked campaign only shared ones, outsiders none. A
 * world with no linked campaign has no topic; the listener's fetch
 * and periodic reconcile keep the rows current. Nothing streams
 * over postgres_changes: policies do not filter DELETEs there, so
 * a player would learn the id of every deleted hidden table.
 */
export function listenToWorldRandomTables(
  worldId: string,
  onChange: (tables: WorldRandomTableRow[]) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  const client = getSupabaseClient();

  return listenToRowsDeferred<WorldRandomTableRow>(
    async () => ({
      client,
      channelName: constructWorldRandomTablesChannelName(worldId),
      bindings: [
        ...(await campaignIdsForWorld(client, worldId)).flatMap(
          (campaignId) =>
            campaignBroadcastBindings<WorldRandomTableRow>(
              campaignId,
              "world_random_tables",
              () =>
                broadcastRowsBinding<WorldRandomTableRow>({
                  table: WORLD_RANDOM_TABLES_TABLE,
                  getKey: (row) => row.id,
                }),
              // Always bind the GM topic optionally: GMs hear
              // unshared tables live, a player's denied join is
              // silent, and the fetch still filters every row.
              true
            )
        ),
      ],
      fetchRows: async () => {
        const { data, error } = await client
          .from(WORLD_RANDOM_TABLES_TABLE)
          .select(WORLD_RANDOM_TABLE_COLUMNS)
          .eq("world_id", worldId)
          .order("created_at", { ascending: true });
        if (error) {
          throw error;
        }
        return ((data ?? []) as unknown[])
          .map(readWorldRandomTableRow)
          .filter((row): row is WorldRandomTableRow => row !== undefined);
      },
      getKey: (row: WorldRandomTableRow) => row.id,
      getUpdatedAt: (row: WorldRandomTableRow) => row.updated_at,
      onRows: (rows: WorldRandomTableRow[]) => {
        onChange(
          [...rows].sort((a, b) =>
            a.created_at.localeCompare(b.created_at)
          )
        );
      },
      onError,
    }),
    onError
  );
}
