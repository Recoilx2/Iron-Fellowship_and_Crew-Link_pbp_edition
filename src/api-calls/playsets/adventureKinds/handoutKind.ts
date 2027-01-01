import { definedColumns } from "api-calls/definedColumns";
import { isRecord } from "functions/isRecord";
import type { AdventureKindDefinition } from "./kindDefinition";

/**
 * The handout kind (#816 tables, definition #822): a player-facing
 * item such as a letter, a wanted poster or a map — text, a picture
 * or both. Its playset and world tables and columns, its row reader
 * and input mapper live here, its one home, and this module adds how
 * a handout row with its picture maps to and from its
 * adventure-package document item (`docs/adventure-package.md`
 * section 5.8). A handout's text is its own column, not a note, so
 * the kind has no notes.
 *
 * The single picture is a picture reference: the row holds the
 * library record's id, the document the picture's key.
 */

export const PLAYSET_HANDOUTS_TABLE = "playset_handouts";

export const PLAYSET_HANDOUT_COLUMNS =
  "id,playset_id,title,text,picture_id,shared_with_players,sort_order,created_at,updated_at";

/** One row of the playset handouts table (#816). */
export interface PlaysetHandoutTableRow {
  id: string;
  playset_id: string;
  title: string;
  /** The handout's Markdown; players see it. */
  text: string;
  /** The library picture this handout shows, if any. */
  picture_id: string | null;
  shared_with_players: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

/** Reads one playset_handouts row, or undefined when it is not shaped like one. */
export function readPlaysetHandoutRow(
  value: unknown
): PlaysetHandoutTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    id,
    playset_id,
    title,
    text,
    picture_id,
    shared_with_players,
    sort_order,
    created_at,
    updated_at,
  } = value;
  if (
    typeof id !== "string" ||
    typeof playset_id !== "string" ||
    typeof title !== "string" ||
    typeof text !== "string" ||
    !(picture_id === null || typeof picture_id === "string") ||
    typeof shared_with_players !== "boolean" ||
    typeof sort_order !== "number" ||
    typeof created_at !== "string" ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return {
    id,
    playset_id,
    title,
    text,
    picture_id,
    shared_with_players,
    sort_order,
    created_at,
    updated_at,
  };
}

/** The writable handout fields, in the app's camelCase. A field left undefined is not sent. */
export interface PlaysetHandoutInput {
  title?: string;
  text?: string;
  sharedWithPlayers?: boolean;
}

const playsetHandoutFieldToColumn: Record<keyof PlaysetHandoutInput, string> = {
  title: "title",
  text: "text",
  sharedWithPlayers: "shared_with_players",
};

/** The handout columns one input names; fields left undefined stay unsent. */
export function playsetHandoutInputToColumns(
  input: PlaysetHandoutInput
): Record<string, unknown> {
  return definedColumns(
    input as Record<string, unknown>,
    playsetHandoutFieldToColumn
  );
}

/** One handout as the adventure package document lists it (section 5.8). */
export interface HandoutDocumentItem {
  key: string;
  title: string;
  /** The handout's Markdown; players see it. */
  text: string;
  /** Key of the picture this handout shows, where it shows one. */
  picture?: string;
  hidden: boolean;
}

/** What a handout row needs beside itself to become a document item. */
export interface HandoutToDocumentContext {
  row: PlaysetHandoutTableRow;
  key: string;
  pictureKey?: string | null;
}

/** What a handout document item needs beside itself to become columns. */
export interface HandoutFromDocumentContext {
  pictureId?: string | null;
}

function handoutRowToDocumentItem(
  context: HandoutToDocumentContext
): HandoutDocumentItem {
  const { row, key } = context;
  return {
    key,
    title: row.title,
    text: row.text,
    ...(context.pictureKey ? { picture: context.pictureKey } : {}),
    hidden: !row.shared_with_players,
  };
}

function handoutDocumentItemToColumns(
  item: HandoutDocumentItem,
  context?: HandoutFromDocumentContext
): Record<string, unknown> {
  return {
    title: item.title,
    text: item.text,
    picture_id: context?.pictureId ?? null,
    shared_with_players: !item.hidden,
  };
}

/** The handout kind's definition (#822). */
export const handoutKindDefinition: AdventureKindDefinition<
  PlaysetHandoutTableRow,
  PlaysetHandoutInput,
  HandoutDocumentItem,
  HandoutToDocumentContext,
  HandoutFromDocumentContext
> = {
  id: "handout",
  labels: { singular: "playset handout", plural: "playset handouts" },
  documentList: "handouts",
  table: PLAYSET_HANDOUTS_TABLE,
  columns: PLAYSET_HANDOUT_COLUMNS,
  worldTable: "world_handouts",
  worldColumns:
    "id,world_id,title,text,picture_id,shared_with_players,sort_order,created_at,updated_at",
  readRow: readPlaysetHandoutRow,
  inputToColumns: playsetHandoutInputToColumns,
  createFailure: "Failed to create playset handout.",
  updateFailure: "Failed to update playset handout.",
  deleteFailure: "Failed to delete playset handout.",
  notFoundMessage: "Playset handout not found",
  references: [
    {
      documentField: "picture",
      rowField: "picture_id",
      targetKind: "picture",
    },
  ],
  hiddenField: { rowField: "shared_with_players", documentField: "hidden" },
  toDocumentItem: handoutRowToDocumentItem,
  fromDocumentItem: handoutDocumentItemToColumns,
};
