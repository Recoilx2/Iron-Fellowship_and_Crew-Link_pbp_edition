import {
  randomTableInputToColumns,
  readRandomTableRowFields,
  type RandomTableInput,
} from "api-calls/randomTableShared";
import type { RandomTableRow } from "../../../../supabase/functions/shared/randomTableRanges";
import type { AdventureKindDefinition } from "./kindDefinition";

/**
 * The random table kind (#366, definition #798): its playset and
 * world tables and columns, its row reader and input mapper (moved
 * here from `_getRef.ts`, which re-exports them), and how a random
 * table row maps to and from its adventure-package document item
 * (`docs/adventure-package.md` section 5.7). Random tables have no
 * notes, GM details or images.
 */

export const PLAYSET_RANDOM_TABLES_TABLE = "playset_random_tables";

export const PLAYSET_RANDOM_TABLE_COLUMNS =
  "id,playset_id,name,shared_with_players,die_size,rows,created_at,updated_at";

/**
 * One row of the playset random tables table (#366): a name, a sharing
 * flag, a die size (null is the default d100) and the ordered rows as a
 * JSON array. Random tables have no notes, GM details or images.
 */
export interface PlaysetRandomTableTableRow {
  id: string;
  playset_id: string;
  name: string;
  shared_with_players: boolean;
  die_size: number | null;
  rows: RandomTableRow[];
  created_at: string;
  updated_at: string;
}

/** Reads one playset_random_tables row, or undefined when it is not shaped like one. */
export function readPlaysetRandomTableRow(
  value: unknown
): PlaysetRandomTableTableRow | undefined {
  const fields = readRandomTableRowFields(value);
  const playsetId = (value as Record<string, unknown> | null)?.playset_id;
  if (!fields || typeof playsetId !== "string") {
    return undefined;
  }
  return { ...fields, playset_id: playsetId };
}

/** The writable playset random table fields, in the app's camelCase (#366). */
export type PlaysetRandomTableInput = RandomTableInput;

/** The random table columns one input names; fields left undefined stay unsent. */
export function playsetRandomTableInputToColumns(
  input: PlaysetRandomTableInput
): Record<string, unknown> {
  return randomTableInputToColumns(input);
}

/** One random table as the adventure package document lists it (section 5.7). */
export interface RandomTableDocumentItem {
  key: string;
  name: string;
  die: number;
  gmOnly: boolean;
  rows: RandomTableRow[];
}

/** What a random table row needs beside itself to become a document item. */
export interface RandomTableToDocumentContext {
  row: PlaysetRandomTableTableRow;
  key: string;
}

function randomTableRowToDocumentItem(
  context: RandomTableToDocumentContext
): RandomTableDocumentItem {
  const { row, key } = context;
  return {
    key,
    name: row.name,
    die: row.die_size ?? 100,
    gmOnly: !row.shared_with_players,
    rows: row.rows.map((tableRow) => ({ ...tableRow })),
  };
}

function randomTableDocumentItemToColumns(
  item: RandomTableDocumentItem
): Record<string, unknown> {
  return {
    name: item.name,
    shared_with_players: !item.gmOnly,
    die_size: item.die,
    rows: item.rows.map((tableRow) => ({ ...tableRow })),
  };
}

/** The random table kind's definition (#798). */
export const randomTableKindDefinition: AdventureKindDefinition<
  PlaysetRandomTableTableRow,
  PlaysetRandomTableInput,
  RandomTableDocumentItem,
  RandomTableToDocumentContext,
  undefined
> = {
  id: "random-table",
  labels: {
    singular: "playset random table",
    plural: "playset random tables",
  },
  label: "playset random table",
  documentList: "tables",
  table: PLAYSET_RANDOM_TABLES_TABLE,
  columns: PLAYSET_RANDOM_TABLE_COLUMNS,
  worldTable: "world_random_tables",
  worldColumns:
    "id,world_id,name,shared_with_players,die_size,rows,created_at,updated_at",
  readRow: readPlaysetRandomTableRow,
  inputToColumns: playsetRandomTableInputToColumns,
  createFailure: "Failed to create playset random table.",
  updateFailure: "Failed to update playset random table.",
  deleteFailure: "Failed to delete playset random table.",
  notFoundMessage: "Playset random table not found",
  references: [],
  hiddenField: { rowField: "shared_with_players", documentField: "gmOnly" },
  toDocumentItem: randomTableRowToDocumentItem,
  fromDocumentItem: randomTableDocumentItemToColumns,
};
