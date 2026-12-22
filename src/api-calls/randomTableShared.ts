import { isRecord } from "functions/isRecord";
import {
  checkRanges,
  type RandomTableRow,
} from "../../supabase/functions/shared/randomTableRanges";

/**
 * The shape every random table area shares (#366 playsets, #390
 * worlds): name, sharing flag, die size (null is the default d100)
 * and the ordered rows as a JSON array on the table's row. The
 * per-area modules own their table names, parent column and access
 * rules; the range refusal, the row fields and the input columns
 * are one copy here so the two areas cannot drift.
 */

/**
 * The writable random table fields, in the app's camelCase. A field
 * left undefined is not sent; a null die size clears back to the
 * default d100.
 */
export interface RandomTableInput {
  name?: string;
  sharedWithPlayers?: boolean;
  dieSize?: number | null;
  rows?: RandomTableRow[];
}

/**
 * Refuses a table whose ranges fail the shared check (#483) with
 * the problem named, before anything is written. Callers run this
 * before asking the database client for anything.
 */
export function refuseBadRandomTableRanges(input: {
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

const randomTableFieldToColumn: Record<keyof RandomTableInput, string> = {
  name: "name",
  sharedWithPlayers: "shared_with_players",
  dieSize: "die_size",
  rows: "rows",
};

/** The random table columns one input names; fields left undefined stay unsent. */
export function randomTableInputToColumns(
  input: RandomTableInput
): Record<string, unknown> {
  const columns: Record<string, unknown> = {};
  for (const [field, column] of Object.entries(randomTableFieldToColumn)) {
    const value = (input as Record<string, unknown>)[field];
    if (value !== undefined) {
      columns[column] = value;
    }
  }
  return columns;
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

/** The parent-free fields of one random table row. */
export interface RandomTableRowFields {
  id: string;
  name: string;
  shared_with_players: boolean;
  die_size: number | null;
  rows: RandomTableRow[];
  created_at: string;
  updated_at: string;
}

/**
 * Reads the fields every random table row shares, or undefined when
 * the value is not shaped like one; the owning module adds its
 * parent column (playset_id or world_id) on top.
 */
export function readRandomTableRowFields(
  value: unknown
): RandomTableRowFields | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    id,
    name,
    shared_with_players,
    die_size,
    rows,
    created_at,
    updated_at,
  } = value;
  if (
    typeof id !== "string" ||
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
    name,
    shared_with_players,
    die_size,
    rows,
    created_at,
    updated_at,
  };
}
