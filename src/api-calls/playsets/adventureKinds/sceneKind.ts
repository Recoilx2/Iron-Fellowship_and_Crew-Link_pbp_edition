import { definedColumns } from "api-calls/definedColumns";
import { isRecord } from "functions/isRecord";
import { isStringArray } from "functions/isStringArray";
import type { AdventureKindDefinition } from "./kindDefinition";

/**
 * The scene kind (#818 tables, definition #822): a set piece inside a
 * chapter — how it opens, what's at stake, what's meant to happen,
 * how it can turn out, who and what it involves, and the source
 * passage it comes from. Its playset and world tables, columns, row
 * reader and input mapper live here, its one home, and this module
 * adds how a scene row maps to and from its adventure-package
 * document item (`docs/adventure-package.md` section 5.10).
 *
 * Scenes nest inside their chapter's `scenes` list rather than
 * standing in a manifest list of their own, and they are always
 * GM-only, so this kind has neither a document list of its own nor a
 * hidden flag. A scene's five link lists are references, held as ids
 * in rows and keys in the document; `passage` names a source book and
 * a section of it, which are not adventure content kinds, so it stays
 * in the mapping rather than in `references`.
 *
 * A world scene also holds its play state (status, outcome and when
 * it changed). That state is the world's alone and never part of the
 * document, so it is read here only to be left out of the mapping.
 */

export const PLAYSET_SCENES_TABLE = "playset_scenes";

export const PLAYSET_SCENE_COLUMNS =
  "id,playset_id,chapter_id,sort_order,title,opening,stakes,intent,win_outcome,lose_outcome,skip_outcome,notes,npc_ids,place_ids,handout_ids,threat_ids,picture_ids,passage_book,passage_section,created_at,updated_at";

/** One row of the playset scenes table (#818). */
export interface PlaysetSceneTableRow {
  id: string;
  playset_id: string;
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
  /** The NPCs this scene involves, in order. */
  npc_ids: string[];
  /** The places this scene involves, in order. */
  place_ids: string[];
  /** The handouts this scene involves, in order. */
  handout_ids: string[];
  /** The threats this scene involves, in order. */
  threat_ids: string[];
  /** The pictures this scene involves, in order. */
  picture_ids: string[];
  /** The source book's key, where the passage names one. */
  passage_book: string | null;
  /** The source book section's key. */
  passage_section: string | null;
  created_at: string;
  updated_at: string;
}

function keyOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

/** Reads one playset_scenes row, or undefined when it is not shaped like one. */
export function readPlaysetSceneRow(
  value: unknown
): PlaysetSceneTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    id,
    playset_id,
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
    created_at,
    updated_at,
  } = value;
  if (
    typeof id !== "string" ||
    typeof playset_id !== "string" ||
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
    !keyOrNull(passage_book) ||
    !keyOrNull(passage_section) ||
    typeof created_at !== "string" ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return {
    id,
    playset_id,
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
    created_at,
    updated_at,
  };
}

/** The writable scene fields, in the app's camelCase. A field left undefined is not sent. */
export interface PlaysetSceneInput {
  title?: string;
  opening?: string;
  stakes?: string;
  intent?: string;
  winOutcome?: string;
  loseOutcome?: string;
  skipOutcome?: string;
  notes?: string;
}

const playsetSceneFieldToColumn: Record<keyof PlaysetSceneInput, string> = {
  title: "title",
  opening: "opening",
  stakes: "stakes",
  intent: "intent",
  winOutcome: "win_outcome",
  loseOutcome: "lose_outcome",
  skipOutcome: "skip_outcome",
  notes: "notes",
};

/** The scene columns one input names; fields left undefined stay unsent. */
export function playsetSceneInputToColumns(
  input: PlaysetSceneInput
): Record<string, unknown> {
  return definedColumns(
    input as Record<string, unknown>,
    playsetSceneFieldToColumn
  );
}

/** What follows each way a scene can turn out (section 5.10), all GM. */
export interface SceneOutcomes {
  win: string;
  lose: string;
  skip: string;
}

/** The source passage a scene comes from (section 5.10). */
export interface ScenePassage {
  /** The section's key, required. */
  section: string;
  /** The book's key, left out when the package has exactly one book. */
  book?: string;
}

/** One scene as the adventure package document lists it (section 5.10). */
export interface SceneDocumentItem {
  key: string;
  title: string;
  opening: string;
  stakes: string;
  intent: string;
  outcomes?: SceneOutcomes;
  notes: string;
  /** Keys of the NPCs this scene involves. */
  npcs: string[];
  /** Keys of the places this scene involves. */
  places: string[];
  /** Keys of the handouts this scene involves. */
  handouts: string[];
  /** Keys of the threats this scene involves. */
  threats: string[];
  /** Keys of the pictures this scene involves. */
  pictures: string[];
  passage?: ScenePassage;
}

/** What a scene row needs beside itself to become a document item. */
export interface SceneToDocumentContext {
  row: PlaysetSceneTableRow;
  key: string;
  /** NPC ids to document keys, for `npcs`. */
  npcKeyById?: ReadonlyMap<string, string>;
  /** Place ids to document keys, for `places`. */
  placeKeyById?: ReadonlyMap<string, string>;
  /** Handout ids to document keys, for `handouts`. */
  handoutKeyById?: ReadonlyMap<string, string>;
  /** Threat ids to document keys, for `threats`. */
  threatKeyById?: ReadonlyMap<string, string>;
  /** Picture ids to document keys, for `pictures`. */
  pictureKeyById?: ReadonlyMap<string, string>;
}

/** What a scene document item needs beside itself to become columns. */
export interface SceneFromDocumentContext {
  /** NPC keys to ids, for `npcs`. */
  npcIdByKey?: ReadonlyMap<string, string>;
  /** Place keys to ids, for `places`. */
  placeIdByKey?: ReadonlyMap<string, string>;
  /** Handout keys to ids, for `handouts`. */
  handoutIdByKey?: ReadonlyMap<string, string>;
  /** Threat keys to ids, for `threats`. */
  threatIdByKey?: ReadonlyMap<string, string>;
  /** Picture keys to ids, for `pictures`. */
  pictureIdByKey?: ReadonlyMap<string, string>;
}

function keysOf(
  ids: string[],
  keyById: ReadonlyMap<string, string> | undefined
): string[] {
  return ids
    .map((id) => keyById?.get(id))
    .filter((key): key is string => key !== undefined);
}

function idsOf(
  keys: string[],
  idByKey: ReadonlyMap<string, string> | undefined
): string[] {
  return keys
    .map((key) => idByKey?.get(key))
    .filter((id): id is string => id !== undefined);
}

function sceneRowToDocumentItem(
  context: SceneToDocumentContext
): SceneDocumentItem {
  const { row, key } = context;
  const hasOutcomes =
    row.win_outcome !== "" || row.lose_outcome !== "" || row.skip_outcome !== "";
  return {
    key,
    title: row.title,
    opening: row.opening,
    stakes: row.stakes,
    intent: row.intent,
    ...(hasOutcomes
      ? {
          outcomes: {
            win: row.win_outcome,
            lose: row.lose_outcome,
            skip: row.skip_outcome,
          },
        }
      : {}),
    notes: row.notes,
    npcs: keysOf(row.npc_ids, context.npcKeyById),
    places: keysOf(row.place_ids, context.placeKeyById),
    handouts: keysOf(row.handout_ids, context.handoutKeyById),
    threats: keysOf(row.threat_ids, context.threatKeyById),
    pictures: keysOf(row.picture_ids, context.pictureKeyById),
    ...(row.passage_section
      ? {
          passage: {
            section: row.passage_section,
            ...(row.passage_book ? { book: row.passage_book } : {}),
          },
        }
      : {}),
  };
}

function sceneDocumentItemToColumns(
  item: SceneDocumentItem,
  context?: SceneFromDocumentContext
): Record<string, unknown> {
  return {
    title: item.title,
    opening: item.opening,
    stakes: item.stakes,
    intent: item.intent,
    win_outcome: item.outcomes?.win ?? "",
    lose_outcome: item.outcomes?.lose ?? "",
    skip_outcome: item.outcomes?.skip ?? "",
    notes: item.notes,
    npc_ids: idsOf(item.npcs, context?.npcIdByKey),
    place_ids: idsOf(item.places, context?.placeIdByKey),
    handout_ids: idsOf(item.handouts, context?.handoutIdByKey),
    threat_ids: idsOf(item.threats, context?.threatIdByKey),
    picture_ids: idsOf(item.pictures, context?.pictureIdByKey),
    passage_book: item.passage?.book ?? null,
    passage_section: item.passage?.section ?? null,
  };
}

/** The scene kind's definition (#822). */
export const sceneKindDefinition: AdventureKindDefinition<
  PlaysetSceneTableRow,
  PlaysetSceneInput,
  SceneDocumentItem,
  SceneToDocumentContext,
  SceneFromDocumentContext
> = {
  id: "scene",
  labels: { singular: "playset scene", plural: "playset scenes" },
  documentList: "chapters",
  table: PLAYSET_SCENES_TABLE,
  columns: PLAYSET_SCENE_COLUMNS,
  worldTable: "world_scenes",
  worldColumns:
    "id,world_id,chapter_id,sort_order,title,opening,stakes,intent,win_outcome,lose_outcome,skip_outcome,notes,npc_ids,place_ids,handout_ids,threat_ids,picture_ids,passage_book,passage_section,status,outcome,outcome_note,status_changed_at,created_at,updated_at",
  readRow: readPlaysetSceneRow,
  inputToColumns: playsetSceneInputToColumns,
  createFailure: "Failed to create playset scene.",
  updateFailure: "Failed to update playset scene.",
  deleteFailure: "Failed to delete playset scene.",
  notFoundMessage: "Playset scene not found",
  references: [
    { documentField: "npcs", rowField: "npc_ids", targetKind: "npc" },
    { documentField: "places", rowField: "place_ids", targetKind: "place" },
    {
      documentField: "handouts",
      rowField: "handout_ids",
      targetKind: "handout",
    },
    {
      documentField: "threats",
      rowField: "threat_ids",
      targetKind: "threat",
    },
    {
      documentField: "pictures",
      rowField: "picture_ids",
      targetKind: "picture",
    },
  ],
  toDocumentItem: sceneRowToDocumentItem,
  fromDocumentItem: sceneDocumentItemToColumns,
};
