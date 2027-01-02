import { definedColumns } from "api-calls/definedColumns";
import { isRecord } from "functions/isRecord";
import { isStringArray } from "functions/isStringArray";
import type { AdventureKindDefinition } from "./kindDefinition";

/**
 * The threat kind (#817 tables, definition #822): a danger with its
 * own goal and a menace track, such as a cult, a demon or a rival.
 * Its playset and world tables, their GM details tables, columns,
 * row readers and input mappers live here, its one home, and this
 * module adds how a threat row with its GM details maps to and from
 * its adventure-package document item (`docs/adventure-package.md`
 * section 5.9). Its GM details hold the goal, what happens when the
 * track fills and the GM's notes; the row's `description` is what
 * players see, so the document's `description` is the row's, never a
 * note.
 *
 * Threat ranks are the NPC ranks, and each rank fills the standard
 * 40-tick track by a different amount; the definition only carries
 * the stored ticks.
 */

export const PLAYSET_THREATS_TABLE = "playset_threats";

export const PLAYSET_THREAT_COLUMNS =
  "id,playset_id,name,rank,menace_ticks,description,picture_ids,shared_with_players,sort_order,created_at,updated_at";

export const PLAYSET_THREAT_GM_DETAILS_TABLE = "playset_threat_gm_details";

export const PLAYSET_THREAT_GM_DETAILS_COLUMNS =
  "threat_id,goal,when_full,notes,updated_at";

/** One row of the playset threats table (#817). */
export interface PlaysetThreatTableRow {
  id: string;
  playset_id: string;
  name: string;
  rank: string;
  /** The menace track's ticks so far, 0 to 40. */
  menace_ticks: number;
  /** What players see if the GM reveals the threat. */
  description: string;
  /** The library pictures this threat carries, in order. */
  picture_ids: string[];
  shared_with_players: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

/** Reads one playset_threats row, or undefined when it is not shaped like one. */
export function readPlaysetThreatRow(
  value: unknown
): PlaysetThreatTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    id,
    playset_id,
    name,
    rank,
    menace_ticks,
    description,
    picture_ids,
    shared_with_players,
    sort_order,
    created_at,
    updated_at,
  } = value;
  if (
    typeof id !== "string" ||
    typeof playset_id !== "string" ||
    typeof name !== "string" ||
    typeof rank !== "string" ||
    typeof menace_ticks !== "number" ||
    typeof description !== "string" ||
    !isStringArray(picture_ids) ||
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
    name,
    rank,
    menace_ticks,
    description,
    picture_ids,
    shared_with_players,
    sort_order,
    created_at,
    updated_at,
  };
}

/** The writable threat fields, in the app's camelCase. A field left undefined is not sent. */
export interface PlaysetThreatInput {
  name?: string;
  rank?: string;
  menaceTicks?: number;
  description?: string;
  sharedWithPlayers?: boolean;
}

const playsetThreatFieldToColumn: Record<keyof PlaysetThreatInput, string> = {
  name: "name",
  rank: "rank",
  menaceTicks: "menace_ticks",
  description: "description",
  sharedWithPlayers: "shared_with_players",
};

/** The threat columns one input names; fields left undefined stay unsent. */
export function playsetThreatInputToColumns(
  input: PlaysetThreatInput
): Record<string, unknown> {
  return definedColumns(
    input as Record<string, unknown>,
    playsetThreatFieldToColumn
  );
}

/** One row of the playset threat GM details table (#817). */
export interface PlaysetThreatGMDetailsTableRow {
  threat_id: string;
  /** What the threat is trying to do. */
  goal: string | null;
  /** What happens when the menace track fills. */
  when_full: string | null;
  notes: string | null;
  updated_at: string;
}

/** Reads one playset_threat_gm_details row, or undefined when it is not shaped like one. */
export function readPlaysetThreatGMDetailsRow(
  value: unknown
): PlaysetThreatGMDetailsTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { threat_id, goal, when_full, notes, updated_at } = value;
  if (
    typeof threat_id !== "string" ||
    !(goal === null || typeof goal === "string") ||
    !(when_full === null || typeof when_full === "string") ||
    !(notes === null || typeof notes === "string") ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return { threat_id, goal, when_full, notes, updated_at };
}

/** The writable threat GM details fields, in the app's camelCase. */
export interface PlaysetThreatGMDetailsInput {
  goal?: string | null;
  whenFull?: string | null;
  notes?: string | null;
}

const playsetThreatGMDetailsFieldToColumn: Record<
  keyof PlaysetThreatGMDetailsInput,
  string
> = {
  goal: "goal",
  whenFull: "when_full",
  notes: "notes",
};

/** The threat GM details columns one input names; fields left undefined stay unsent. */
export function playsetThreatGMDetailsInputToColumns(
  input: PlaysetThreatGMDetailsInput
): Record<string, unknown> {
  return definedColumns(
    input as Record<string, unknown>,
    playsetThreatGMDetailsFieldToColumn
  );
}

/** One threat as the adventure package document lists it (section 5.9). */
export interface ThreatDocumentItem {
  key: string;
  name: string;
  rank: string;
  /** GM details: what the threat is trying to do. */
  goal: string;
  /** What players see if the GM reveals the threat. */
  description: string;
  /** GM details: what happens when the menace track fills. */
  whenFull: string;
  /** GM details: anything else the GM needs. */
  notes: string;
  menaceTicks: number;
  /** Keys of the pictures this threat carries. */
  pictures: string[];
  hidden: boolean;
}

/** What a threat row needs beside itself to become a document item. */
export interface ThreatToDocumentContext {
  row: PlaysetThreatTableRow;
  gmDetails?: PlaysetThreatGMDetailsTableRow | null;
  key: string;
  pictureKeys?: string[];
}

/** What a threat document item needs beside itself to become columns. */
export interface ThreatFromDocumentContext {
  /** The library pictures its picture keys resolved to, in order. */
  pictureIds?: string[];
}

/** The threat kind's definition, with the GM details the shared shape has no slot for. */
export interface ThreatKindDefinition extends AdventureKindDefinition<
  PlaysetThreatTableRow,
  PlaysetThreatInput,
  ThreatDocumentItem,
  ThreatToDocumentContext,
  ThreatFromDocumentContext
> {
  gmDetailsTable: string;
  gmDetailsColumns: string;
  worldGMDetailsTable: string;
  worldGMDetailsColumns: string;
  readGMDetailsRow: (
    value: unknown
  ) => PlaysetThreatGMDetailsTableRow | undefined;
  gmDetailsInputToColumns: (
    input: PlaysetThreatGMDetailsInput
  ) => Record<string, unknown>;
  /** How a document item's GM details become GM details columns. */
  gmDetailsFromDocumentItem: (
    item: ThreatDocumentItem
  ) => Record<string, unknown>;
  gmDetailsIdColumn: string;
  gmDetailsFailure: string;
}

function threatRowToDocumentItem(
  context: ThreatToDocumentContext
): ThreatDocumentItem {
  const { row, key } = context;
  const gmDetails = context.gmDetails ?? undefined;
  return {
    key,
    name: row.name,
    rank: row.rank,
    goal: gmDetails?.goal ?? "",
    description: row.description,
    whenFull: gmDetails?.when_full ?? "",
    notes: gmDetails?.notes ?? "",
    menaceTicks: row.menace_ticks,
    pictures: context.pictureKeys ?? [],
    hidden: !row.shared_with_players,
  };
}

function threatDocumentItemToColumns(
  item: ThreatDocumentItem,
  context?: ThreatFromDocumentContext
): Record<string, unknown> {
  return {
    name: item.name,
    rank: item.rank,
    menace_ticks: item.menaceTicks,
    description: item.description,
    picture_ids: context?.pictureIds ?? [],
    shared_with_players: !item.hidden,
  };
}

function threatGMDetailsDocumentItemToColumns(
  item: ThreatDocumentItem
): Record<string, unknown> {
  return {
    goal: item.goal ? item.goal : null,
    when_full: item.whenFull ? item.whenFull : null,
    notes: item.notes ? item.notes : null,
  };
}

/** The threat kind's definition (#822). */
export const threatKindDefinition: ThreatKindDefinition = {
  id: "threat",
  labels: { singular: "playset threat", plural: "playset threats" },
  documentList: "threats",
  table: PLAYSET_THREATS_TABLE,
  columns: PLAYSET_THREAT_COLUMNS,
  worldTable: "world_threats",
  worldColumns:
    "id,world_id,name,rank,menace_ticks,description,picture_ids,shared_with_players,sort_order,status,created_at,updated_at",
  readRow: readPlaysetThreatRow,
  inputToColumns: playsetThreatInputToColumns,
  createFailure: "Failed to create playset threat.",
  updateFailure: "Failed to update playset threat.",
  deleteFailure: "Failed to delete playset threat.",
  notFoundMessage: "Playset threat not found",
  references: [
    {
      documentField: "pictures",
      rowField: "picture_ids",
      targetKind: "picture",
    },
  ],
  hiddenField: { rowField: "shared_with_players", documentField: "hidden" },
  gmDetailsTable: PLAYSET_THREAT_GM_DETAILS_TABLE,
  gmDetailsColumns: PLAYSET_THREAT_GM_DETAILS_COLUMNS,
  worldGMDetailsTable: "world_threat_gm_details",
  worldGMDetailsColumns: PLAYSET_THREAT_GM_DETAILS_COLUMNS,
  readGMDetailsRow: readPlaysetThreatGMDetailsRow,
  gmDetailsInputToColumns: playsetThreatGMDetailsInputToColumns,
  gmDetailsFromDocumentItem: threatGMDetailsDocumentItemToColumns,
  gmDetailsIdColumn: "threat_id",
  gmDetailsFailure: "Failed to save playset threat GM details.",
  toDocumentItem: threatRowToDocumentItem,
  fromDocumentItem: threatDocumentItemToColumns,
};
