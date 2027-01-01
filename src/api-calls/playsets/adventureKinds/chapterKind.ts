import { definedColumns } from "api-calls/definedColumns";
import { isRecord } from "functions/isRecord";
import type { AdventureKindDefinition } from "./kindDefinition";
import type { SceneDocumentItem } from "./sceneKind";

/**
 * The chapter kind (#818 tables, definition #822): a run of scenes in
 * story order. Its playset and world tables, columns, row reader and
 * input mapper live here, its one home, and this module adds how a
 * chapter row with its scenes maps to and from its adventure-package
 * document item (`docs/adventure-package.md` section 5.10). A
 * chapter is always GM-only, so it has no hidden flag, and its scenes
 * ride nested in the chapter's `scenes` list in story order, mapped by
 * the scene kind's own definition.
 */

export const PLAYSET_CHAPTERS_TABLE = "playset_chapters";

export const PLAYSET_CHAPTER_COLUMNS =
  "id,playset_id,title,summary,sort_order,created_at,updated_at";

/** One row of the playset chapters table (#818). */
export interface PlaysetChapterTableRow {
  id: string;
  playset_id: string;
  title: string;
  /** The chapter's Markdown summary; GM only. */
  summary: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

/** Reads one playset_chapters row, or undefined when it is not shaped like one. */
export function readPlaysetChapterRow(
  value: unknown
): PlaysetChapterTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { id, playset_id, title, summary, sort_order, created_at, updated_at } =
    value;
  if (
    typeof id !== "string" ||
    typeof playset_id !== "string" ||
    typeof title !== "string" ||
    typeof summary !== "string" ||
    typeof sort_order !== "number" ||
    typeof created_at !== "string" ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return { id, playset_id, title, summary, sort_order, created_at, updated_at };
}

/** The writable chapter fields, in the app's camelCase. A field left undefined is not sent. */
export interface PlaysetChapterInput {
  title?: string;
  summary?: string;
}

const playsetChapterFieldToColumn: Record<keyof PlaysetChapterInput, string> = {
  title: "title",
  summary: "summary",
};

/** The chapter columns one input names; fields left undefined stay unsent. */
export function playsetChapterInputToColumns(
  input: PlaysetChapterInput
): Record<string, unknown> {
  return definedColumns(
    input as Record<string, unknown>,
    playsetChapterFieldToColumn
  );
}

/** One chapter as the adventure package document lists it (section 5.10). */
export interface ChapterDocumentItem {
  key: string;
  title: string;
  /** The chapter's Markdown summary; GM only. */
  summary: string;
  /** The chapter's scenes, in story order. */
  scenes: SceneDocumentItem[];
}

/** What a chapter row needs beside itself to become a document item. */
export interface ChapterToDocumentContext {
  row: PlaysetChapterTableRow;
  key: string;
  scenes: SceneDocumentItem[];
}

/** What a chapter document item needs beside itself to become columns. */
export interface ChapterFromDocumentContext {
  /** The chapter's scenes, mapped back to their columns by the scene kind. */
  scenes?: readonly SceneDocumentItem[];
}

function chapterRowToDocumentItem(
  context: ChapterToDocumentContext
): ChapterDocumentItem {
  const { row, key } = context;
  return {
    key,
    title: row.title,
    summary: row.summary,
    scenes: context.scenes,
  };
}

function chapterDocumentItemToColumns(
  item: ChapterDocumentItem
): Record<string, unknown> {
  return {
    title: item.title,
    summary: item.summary,
  };
}

/** The chapter kind's definition (#822). */
export const chapterKindDefinition: AdventureKindDefinition<
  PlaysetChapterTableRow,
  PlaysetChapterInput,
  ChapterDocumentItem,
  ChapterToDocumentContext,
  ChapterFromDocumentContext
> = {
  id: "chapter",
  labels: { singular: "playset chapter", plural: "playset chapters" },
  documentList: "chapters",
  table: PLAYSET_CHAPTERS_TABLE,
  columns: PLAYSET_CHAPTER_COLUMNS,
  worldTable: "world_chapters",
  worldColumns:
    "id,world_id,title,summary,sort_order,created_at,updated_at",
  readRow: readPlaysetChapterRow,
  inputToColumns: playsetChapterInputToColumns,
  createFailure: "Failed to create playset chapter.",
  updateFailure: "Failed to update playset chapter.",
  deleteFailure: "Failed to delete playset chapter.",
  notFoundMessage: "Playset chapter not found",
  references: [],
  toDocumentItem: chapterRowToDocumentItem,
  fromDocumentItem: chapterDocumentItemToColumns,
};
