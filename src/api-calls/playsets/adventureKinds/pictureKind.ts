import { definedColumns } from "api-calls/definedColumns";
import { isNumberOrNull } from "functions/isNumberOrNull";
import { isRecord } from "functions/isRecord";
import { isStringArray } from "functions/isStringArray";
import type { PictureKind } from "../../../../supabase/functions/shared/adventureDocument";
import type { AdventureKindDefinition } from "./kindDefinition";

/**
 * The picture kind (#813 record, definition #822): one row per
 * stored picture file — its storage and preview names, digest, the
 * file's original name and package path, mime type, size, size in
 * pixels, caption, tags, kind and the sharing flag every other kind
 * uses — and how a row maps to and from its adventure-package
 * document item (`docs/adventure-package.md` section 5.3).
 *
 * The file itself is shared, not copied: it stays in the adventure's
 * storage, and this definition only describes its record. The
 * document's `file` is the package path, or the original file name
 * when the picture came from an upload rather than a package; the
 * way back writes the record's own facts only, because an import
 * stores the file itself before it writes the record.
 *
 * Neither picture table has an `updated_at` column (20270301060000
 * created them with `created_at` alone, and a record never moves), so
 * neither column list names one: selecting it answers "column
 * playset_pictures.updated_at does not exist" and every library read
 * fails (#843).
 */

export const PLAYSET_PICTURES_TABLE = "playset_pictures";

export const PLAYSET_PICTURE_COLUMNS =
  "id,playset_id,storage_name,preview_name,digest,original_file_name,package_path,mime_type,size_bytes,width,height,caption,tags,kind,shared_with_players,created_at";

/** What a picture is, for filtering and suggestions (the database's own values). */
export type { PictureKind };

/** One row of the playset pictures table (#813). */
export interface PlaysetPictureTableRow {
  id: string;
  playset_id: string;
  /** The stored file's name in the adventure's folder. */
  storage_name: string;
  /** The small preview's name, where one was made. */
  preview_name: string | null;
  /** The SHA-256 digest of the file's bytes, the record's identity within the adventure. */
  digest: string;
  original_file_name: string;
  /** The picture's path in the package it came from, when it came from one. */
  package_path: string;
  mime_type: string;
  size_bytes: number;
  width: number | null;
  height: number | null;
  caption: string;
  tags: string[];
  kind: PictureKind;
  shared_with_players: boolean;
  created_at: string;
}

function isKnownPictureKind(value: unknown): value is PictureKind {
  return (
    value === "map" ||
    value === "portrait" ||
    value === "handout" ||
    value === "lore" ||
    value === "scene" ||
    value === "other"
  );
}

/** Reads one playset_pictures row, or undefined when it is not shaped like one. */
export function readPlaysetPictureRow(
  value: unknown
): PlaysetPictureTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    id,
    playset_id,
    storage_name,
    preview_name,
    digest,
    original_file_name,
    package_path,
    mime_type,
    size_bytes,
    width,
    height,
    caption,
    tags,
    kind,
    shared_with_players,
    created_at,
  } = value;
  if (
    typeof id !== "string" ||
    typeof playset_id !== "string" ||
    typeof storage_name !== "string" ||
    !(preview_name === null || typeof preview_name === "string") ||
    typeof digest !== "string" ||
    typeof original_file_name !== "string" ||
    typeof package_path !== "string" ||
    typeof mime_type !== "string" ||
    typeof size_bytes !== "number" ||
    !isNumberOrNull(width) ||
    !isNumberOrNull(height) ||
    typeof caption !== "string" ||
    !isStringArray(tags) ||
    !isKnownPictureKind(kind) ||
    typeof shared_with_players !== "boolean" ||
    typeof created_at !== "string"
  ) {
    return undefined;
  }
  return {
    id,
    playset_id,
    storage_name,
    preview_name,
    digest,
    original_file_name,
    package_path,
    mime_type,
    size_bytes,
    width,
    height,
    caption,
    tags,
    kind,
    shared_with_players,
    created_at,
  };
}

/**
 * The writable picture fields, in the app's camelCase: the record's
 * editable facts. Its file, preview, digest and size come from the
 * upload, and its hidden flag from Reveal and Hide. A field left
 * undefined is not sent.
 */
export interface PlaysetPictureInput {
  caption?: string;
  tags?: string[];
  kind?: PictureKind;
  sharedWithPlayers?: boolean;
}

const playsetPictureFieldToColumn: Record<keyof PlaysetPictureInput, string> = {
  caption: "caption",
  tags: "tags",
  kind: "kind",
  sharedWithPlayers: "shared_with_players",
};

/** The picture columns one input names; fields left undefined stay unsent. */
export function playsetPictureInputToColumns(
  input: PlaysetPictureInput
): Record<string, unknown> {
  return definedColumns(
    input as Record<string, unknown>,
    playsetPictureFieldToColumn
  );
}

/** One picture as the adventure package document lists it (section 5.3). */
export interface PictureDocumentItem {
  key: string;
  /** The file's path in the package, or its original file name for an upload. */
  file: string;
  caption: string;
  tags: string[];
  kind: PictureKind;
  hidden: boolean;
}

/** What a picture row needs beside itself to become a document item. */
export interface PictureToDocumentContext {
  row: PlaysetPictureTableRow;
  key: string;
}

function pictureRowToDocumentItem(
  context: PictureToDocumentContext
): PictureDocumentItem {
  const { row, key } = context;
  return {
    key,
    file: row.package_path ? row.package_path : row.original_file_name,
    caption: row.caption,
    tags: [...row.tags],
    kind: row.kind,
    hidden: !row.shared_with_players,
  };
}

function pictureDocumentItemToColumns(
  item: PictureDocumentItem
): Record<string, unknown> {
  return {
    caption: item.caption,
    tags: [...item.tags],
    kind: item.kind,
    shared_with_players: !item.hidden,
  };
}

/** The picture kind's definition (#822). */
export const pictureKindDefinition: AdventureKindDefinition<
  PlaysetPictureTableRow,
  PlaysetPictureInput,
  PictureDocumentItem,
  PictureToDocumentContext,
  undefined
> = {
  id: "picture",
  labels: { singular: "picture", plural: "pictures" },
  documentList: "pictures",
  table: PLAYSET_PICTURES_TABLE,
  columns: PLAYSET_PICTURE_COLUMNS,
  worldTable: "world_pictures",
  worldColumns:
    "id,world_id,storage_name,preview_name,digest,original_file_name,package_path,mime_type,size_bytes,width,height,caption,tags,kind,shared_with_players,created_at",
  readRow: readPlaysetPictureRow,
  inputToColumns: playsetPictureInputToColumns,
  createFailure: "Failed to create picture.",
  updateFailure: "Failed to update picture.",
  deleteFailure: "Failed to delete picture.",
  notFoundMessage: "Picture not found",
  references: [],
  hiddenField: { rowField: "shared_with_players", documentField: "hidden" },
  toDocumentItem: pictureRowToDocumentItem,
  fromDocumentItem: pictureDocumentItemToColumns,
};
