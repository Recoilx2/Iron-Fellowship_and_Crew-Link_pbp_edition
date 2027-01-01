import { definedColumns } from "api-calls/definedColumns";
import { isRecord } from "functions/isRecord";
import { isStringArray } from "functions/isStringArray";
import { markdownToYjsUpdate } from "services/export/markdownToYjs";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import type { AdventureKindDefinition } from "./kindDefinition";

/**
 * The lore entry kind (#365, definition #798): its playset and
 * world tables and columns, its row reader and input mapper (moved
 * here from `_getRef.ts`, which re-exports them), and how a lore
 * row with its public and GM-only notes maps to and from its
 * adventure-package document item (`docs/adventure-package.md`
 * section 5.6). Notes convert with the existing Markdown
 * converters, never a new one.
 */

export const PLAYSET_LORE_TABLE = "playset_lore";

export const PLAYSET_LORE_COLUMNS =
  "id,playset_id,name,image_filenames,icon,shared_with_players,tags,picture_ids,created_at,updated_at";

/**
 * One row of the playset lore table (#365), mirroring a world lore
 * row column for column.
 */
export interface PlaysetLoreTableRow {
  id: string;
  playset_id: string;
  name: string;
  image_filenames: string[];
  icon: Record<string, unknown> | null;
  shared_with_players: boolean;
  tags: string[];
  /** The library pictures this lore entry carries, in order (#820). */
  picture_ids: string[];
  created_at: string;
  updated_at: string;
}

/** Reads one playset_lore row, or undefined when it is not shaped like one. */
export function readPlaysetLoreRow(
  value: unknown
): PlaysetLoreTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    id,
    playset_id,
    name,
    image_filenames,
    icon,
    shared_with_players,
    tags,
    picture_ids,
    created_at,
    updated_at,
  } = value;
  if (
    typeof id !== "string" ||
    typeof playset_id !== "string" ||
    typeof name !== "string" ||
    !isStringArray(image_filenames) ||
    !(icon === null || isRecord(icon)) ||
    typeof shared_with_players !== "boolean" ||
    !isStringArray(tags) ||
    typeof created_at !== "string" ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  // A read without the column (an older select or export) reads as no
  // library pictures yet (#820); any other non-array value refuses the
  // row.
  if (picture_ids !== undefined && !isStringArray(picture_ids)) {
    return undefined;
  }
  return {
    id,
    playset_id,
    name,
    image_filenames,
    icon,
    shared_with_players,
    tags,
    picture_ids: (picture_ids as string[] | undefined) ?? [],
    created_at,
    updated_at,
  };
}

/**
 * The writable lore fields, in the app's camelCase, shared by the
 * create and update calls (#365). A field left undefined is not sent.
 */
export interface PlaysetLoreInput {
  name?: string;
  imageFilenames?: string[];
  icon?: Record<string, unknown> | null;
  sharedWithPlayers?: boolean;
  tags?: string[];
}

const playsetLoreFieldToColumn: Record<keyof PlaysetLoreInput, string> = {
  name: "name",
  imageFilenames: "image_filenames",
  icon: "icon",
  sharedWithPlayers: "shared_with_players",
  tags: "tags",
};

/** The lore columns one input names; fields left undefined stay unsent. */
export function playsetLoreInputToColumns(
  input: PlaysetLoreInput
): Record<string, unknown> {
  return definedColumns(
    input as Record<string, unknown>,
    playsetLoreFieldToColumn
  );
}

/** One lore entry as the adventure package document lists it (section 5.6). */
export interface LoreDocumentItem {
  key: string;
  name: string;
  tags: string[];
  /** The public note as Markdown; players see it. */
  text: string;
  /** The GM-only note as Markdown. */
  gmNotes: string;
  /** Keys of the pictures this entry carries. */
  pictures: string[];
  hidden: boolean;
  /** App-only values (the entry's icon). */
  app?: { icon?: Record<string, unknown> | null };
}

/** What a lore row needs beside itself to become a document item. */
export interface LoreToDocumentContext {
  row: PlaysetLoreTableRow;
  key: string;
  publicNoteContent?: Uint8Array | null;
  gmNoteContent?: Uint8Array | null;
  pictureKeys?: string[];
}

/** What a lore document item needs beside itself to become columns. */
export interface LoreFromDocumentContext {
  /** The library pictures its picture keys resolved to, in order. */
  pictureIds?: string[];
  /** The stored image filenames its picture keys resolved to, in order. */
  pictureFilenames?: string[];
}

function loreRowToDocumentItem(context: LoreToDocumentContext): LoreDocumentItem {
  const { row, key } = context;
  return {
    key,
    name: row.name,
    tags: [...row.tags],
    text: yjsUpdateToMarkdown(context.publicNoteContent),
    gmNotes: yjsUpdateToMarkdown(context.gmNoteContent),
    pictures: context.pictureKeys ?? [],
    hidden: !row.shared_with_players,
    ...(row.icon ? { app: { icon: row.icon } } : {}),
  };
}

function loreDocumentItemToNoteContents(item: LoreDocumentItem): {
  publicNoteContent: Uint8Array;
  gmNoteContent: Uint8Array;
} {
  return {
    publicNoteContent: markdownToYjsUpdate(item.text),
    gmNoteContent: markdownToYjsUpdate(item.gmNotes),
  };
}

function loreDocumentItemToColumns(
  item: LoreDocumentItem,
  context?: LoreFromDocumentContext
): Record<string, unknown> {
  return {
    name: item.name,
    image_filenames: context?.pictureFilenames ?? [],
    picture_ids: context?.pictureIds ?? [],
    icon: item.app?.icon ?? null,
    shared_with_players: !item.hidden,
    tags: [...item.tags],
  };
}

/** The lore entry kind's definition (#798). */
export const loreKindDefinition: AdventureKindDefinition<
  PlaysetLoreTableRow,
  PlaysetLoreInput,
  LoreDocumentItem,
  LoreToDocumentContext,
  LoreFromDocumentContext
> = {
  id: "lore",
  labels: { singular: "playset lore entry", plural: "playset lore entries" },
  documentList: "lore",
  table: PLAYSET_LORE_TABLE,
  columns: PLAYSET_LORE_COLUMNS,
  worldTable: "world_lore",
  worldColumns:
    "id,world_id,name,image_filenames,icon,shared_with_players,tags,picture_ids,created_at,updated_at",
  readRow: readPlaysetLoreRow,
  inputToColumns: playsetLoreInputToColumns,
  createFailure: "Failed to create playset lore entry.",
  updateFailure: "Failed to update playset lore entry.",
  deleteFailure: "Failed to delete playset lore entry.",
  notFoundMessage: "Playset lore entry not found",
  references: [
    {
      documentField: "pictures",
      rowField: "picture_ids",
      targetKind: "picture",
    },
  ],
  pictureRowField: "image_filenames",
  hiddenField: { rowField: "shared_with_players", documentField: "hidden" },
  noteParentColumn: "lore_id",
  toDocumentItem: loreRowToDocumentItem,
  fromDocumentItem: loreDocumentItemToColumns,
  documentItemToNoteContents: loreDocumentItemToNoteContents,
};
