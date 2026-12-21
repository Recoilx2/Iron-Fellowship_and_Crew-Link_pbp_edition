import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { checkRanges } from "../../../supabase/functions/shared/randomTableRanges";
import {
  PLAYSET_RANDOM_TABLE_COLUMNS,
  PLAYSET_RANDOM_TABLES_TABLE,
  playsetRandomTableInputToColumns,
  readPlaysetRandomTableRow,
  type PlaysetRandomTableInput,
  type PlaysetRandomTableTableRow,
} from "./_getRef";

export type {
  PlaysetRandomTableInput,
  PlaysetRandomTableTableRow,
} from "./_getRef";

/**
 * The playset random tables API (#366): lists, creates, updates and
 * deletes one playset's random tables. Unlike the other playset items
 * a random table has no notes, GM details or stored images, so this
 * module stands alone instead of sharing the item-kind body.
 *
 * Every insert and update runs the shared range check
 * (`supabase/functions/shared/randomTableRanges.ts`) before anything
 * is written, and a failing table is refused with the problem named;
 * the database does not check ranges (#483). Row-level security is
 * creator-only, so only the playset's creator ever reads or writes
 * these rows.
 */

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
 * Every random table of one playset (#366), oldest first -- everything
 * the creator's Random tables section shows. Row-level security is
 * creator-only, so any other signed-in user reads an empty list. A
 * failed read rejects: callers must not mistake a failure for none.
 */
export async function listPlaysetRandomTables(params: {
  playsetId: string;
}): Promise<PlaysetRandomTableTableRow[]> {
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_RANDOM_TABLES_TABLE)
    .select(PLAYSET_RANDOM_TABLE_COLUMNS)
    .eq("playset_id", params.playsetId)
    .order("created_at", { ascending: true });
  if (error) {
    throw new Error(
      `${PLAYSET_RANDOM_TABLES_TABLE} request failed: ${error.message}`
    );
  }
  return (data ?? [])
    .map(readPlaysetRandomTableRow)
    .filter((row): row is PlaysetRandomTableTableRow => row !== undefined);
}

/**
 * Adds one random table (#366) to a playset the caller created and
 * returns its row. The ranges are checked first: a table with a gap
 * or overlap, or running past its die size (a d100 when none is set),
 * is refused with the problem named and nothing is written. Any other
 * failure throws and takes the usual generic message.
 */
export const createPlaysetRandomTable = createApiFunction<
  { playsetId: string } & PlaysetRandomTableInput,
  PlaysetRandomTableTableRow
>(async (params) => {
  const { playsetId, ...input } = params;
  const name = input.name?.trim() ?? "";
  if (!name) {
    throw new Error("A playset random table needs a name.");
  }
  refuseBadRanges(input);
  const columns = playsetRandomTableInputToColumns({ ...input, name });
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_RANDOM_TABLES_TABLE)
    .insert({ playset_id: playsetId, ...columns })
    .select(PLAYSET_RANDOM_TABLE_COLUMNS)
    .single();
  if (error) {
    throw error;
  }
  const row = readPlaysetRandomTableRow(data);
  if (!row) {
    throw new Error("Failed to create playset random table.");
  }
  return row;
}, "Failed to create playset random table.");

/**
 * Updates one random table (#366) and returns the row as it now
 * stands. Only the fields given are sent; a name is trimmed and must
 * not be blank. An update that changes the die size or the rows runs
 * the range check over the table as it would stand -- fetching the
 * current row first when only one half is given -- and refuses a
 * failing table with the problem named, writing nothing. Row-level
 * security allows the update only on the caller's own playsets.
 */
export const updatePlaysetRandomTable = createApiFunction<
  { randomTableId: string } & PlaysetRandomTableInput,
  PlaysetRandomTableTableRow
>(async (params) => {
  const { randomTableId, ...input } = params;
  if (input.name !== undefined) {
    const name = input.name.trim();
    if (!name) {
      throw new Error("A playset random table needs a name.");
    }
    input.name = name;
  }
  if (input.rows !== undefined || input.dieSize !== undefined) {
    let dieSize = input.dieSize;
    let rows = input.rows;
    if (rows === undefined || dieSize === undefined) {
      const { data, error } = await getSupabaseClient()
        .from(PLAYSET_RANDOM_TABLES_TABLE)
        .select(PLAYSET_RANDOM_TABLE_COLUMNS)
        .eq("id", randomTableId)
        .maybeSingle();
      if (error) {
        throw error;
      }
      const current = readPlaysetRandomTableRow(data);
      if (!current) {
        throw new Error("Playset random table not found");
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
  const columns = playsetRandomTableInputToColumns(input);
  if (Object.keys(columns).length === 0) {
    throw new Error("Nothing to update on the playset random table.");
  }
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_RANDOM_TABLES_TABLE)
    .update(columns)
    .eq("id", randomTableId)
    .select(PLAYSET_RANDOM_TABLE_COLUMNS)
    .single();
  if (error) {
    throw error;
  }
  const row = readPlaysetRandomTableRow(data);
  if (!row) {
    throw new Error("Failed to update playset random table.");
  }
  return row;
}, "Failed to update playset random table.");

/**
 * Deletes one random table (#366) the caller created. A random table
 * has no stored images, notes or GM details to take with it, so the
 * row goes alone. Row-level security refuses anyone else's row (no
 * row comes back), which fails with the usual generic message.
 */
export const deletePlaysetRandomTable = createApiFunction<
  { randomTableId: string },
  void
>(async (params) => {
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_RANDOM_TABLES_TABLE)
    .delete()
    .eq("id", params.randomTableId)
    .select("id");
  if (error) {
    throw error;
  }
  if (!data || data.length === 0) {
    throw new Error("Playset random table not found");
  }
}, "Failed to delete playset random table.");
