import {
  WORLD_NPC_GM_DETAILS_TABLE,
  WORLD_NPCS_TABLE,
} from "api-calls/world/npcs/_getRef";
import { markdownToYjsUpdate } from "services/export/markdownToYjs";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import {
  PLAYSET_NPC_COLUMNS,
  PLAYSET_NPC_GM_DETAILS_COLUMNS,
  PLAYSET_NPC_GM_DETAILS_TABLE,
  PLAYSET_NPCS_TABLE,
  playsetNPCGMDetailsInputToColumns,
  playsetNPCInputToColumns,
  readPlaysetNPCGMDetailsRow,
  readPlaysetNPCRow,
  type PlaysetNPCGMDetailsInput,
  type PlaysetNPCGMDetailsTableRow,
  type PlaysetNPCInput,
  type PlaysetNPCTableRow,
} from "../_getRef";
import type { AdventureKindDefinition } from "./kindDefinition";

/**
 * The NPC kind (#364, definition #882): NPCs are playset NPCs, as
 * the app has always called them. Its playset and world tables,
 * their GM details tables, columns, row readers and input mappers
 * stay in the shared row readers (`../_getRef.ts`), their one home,
 * and are taken from there — never copied. This module adds how an
 * NPC row with its GM details and its public and GM-only notes
 * maps to and from its adventure-package document item
 * (`docs/adventure-package.md` section 5.5). Notes convert with the
 * existing Markdown converters, never a new one. The document's
 * `wants` is the GM details' goal, and `lastSeenAt` names a place
 * by key, as a place's parent does.
 */

/** One NPC as the adventure package document lists it (section 5.5). */
export interface NPCDocumentItem {
  key: string;
  name: string;
  rank?: string;
  /** GM details: what the NPC is in the adventure. */
  role: string;
  /** GM details: what the NPC is after, stored as its goal. */
  wants: string;
  voice: string;
  pronouns: string;
  species: string;
  callsign: string;
  descriptor: string;
  disposition: string;
  activity: string;
  firstLook: string;
  revealedAspect: string;
  /** Key of the place the NPC was last seen at. */
  lastSeenAt?: string;
  /** The public note as Markdown; players see it. */
  description: string;
  /** The GM-only note as Markdown. */
  gmNotes: string;
  /** Keys of the pictures this NPC carries. */
  pictures: string[];
  hidden: boolean;
  /**
   * App-only values (the NPC's icon, and its character connections,
   * bonds and bond progress — the last being app state no document
   * field names).
   */
  app?: {
    icon?: Record<string, unknown>;
    characterConnections?: Record<string, boolean>;
    characterBonds?: Record<string, boolean>;
    characterBondProgress?: Record<string, number>;
  };
}

/** What an NPC row needs beside itself to become a document item. */
export interface NPCToDocumentContext {
  row: PlaysetNPCTableRow;
  gmDetails?: PlaysetNPCGMDetailsTableRow | null;
  key: string;
  publicNoteContent?: Uint8Array | null;
  gmNoteContent?: Uint8Array | null;
  pictureKeys?: string[];
  /** Place ids to document keys, for `lastSeenAt`. */
  placeKeyById?: ReadonlyMap<string, string>;
}

/** What an NPC document item needs beside itself to become columns. */
export interface NPCFromDocumentContext {
  /** The library pictures its picture keys resolved to, in order. */
  pictureIds?: string[];
  /** The stored image filenames its picture keys resolved to, in order. */
  pictureFilenames?: string[];
  /** Place keys to ids, for `lastSeenAt`. */
  placeIdByKey?: ReadonlyMap<string, string>;
}

/** The NPC kind's definition, with the GM details the shared shape has no slot for. */
export interface NPCKindDefinition extends AdventureKindDefinition<
  PlaysetNPCTableRow,
  PlaysetNPCInput,
  NPCDocumentItem,
  NPCToDocumentContext,
  NPCFromDocumentContext
> {
  gmDetailsTable: string;
  gmDetailsColumns: string;
  worldGMDetailsTable: string;
  worldGMDetailsColumns: string;
  readGMDetailsRow: (
    value: unknown
  ) => PlaysetNPCGMDetailsTableRow | undefined;
  gmDetailsInputToColumns: (
    input: PlaysetNPCGMDetailsInput
  ) => Record<string, unknown>;
  /** How a document item's GM details become GM details columns. */
  gmDetailsFromDocumentItem: (
    item: NPCDocumentItem
  ) => Record<string, unknown>;
  gmDetailsIdColumn: string;
  gmDetailsFailure: string;
}

function npcRowToDocumentItem(
  context: NPCToDocumentContext
): NPCDocumentItem {
  const { row, key } = context;
  const gmDetails = context.gmDetails ?? undefined;

  const app: NonNullable<NPCDocumentItem["app"]> = {
    ...(row.icon ? { icon: row.icon } : {}),
    ...(Object.keys(row.character_connections).length > 0
      ? { characterConnections: { ...row.character_connections } }
      : {}),
    ...(Object.keys(row.character_bonds).length > 0
      ? { characterBonds: { ...row.character_bonds } }
      : {}),
    ...(Object.keys(row.character_bond_progress).length > 0
      ? { characterBondProgress: { ...row.character_bond_progress } }
      : {}),
  };

  return {
    key,
    name: row.name,
    ...(row.rank ? { rank: row.rank } : {}),
    role: gmDetails?.role ?? "",
    wants: gmDetails?.goal ?? "",
    voice: row.voice ?? "",
    pronouns: row.pronouns ?? "",
    species: row.species ?? "",
    callsign: row.callsign ?? "",
    descriptor: gmDetails?.descriptor ?? "",
    disposition: gmDetails?.disposition ?? "",
    activity: gmDetails?.activity ?? "",
    firstLook: gmDetails?.first_look ?? "",
    revealedAspect: gmDetails?.revealed_aspect ?? "",
    ...(row.last_location_id &&
    context.placeKeyById?.has(row.last_location_id)
      ? { lastSeenAt: context.placeKeyById.get(row.last_location_id) }
      : {}),
    description: yjsUpdateToMarkdown(context.publicNoteContent),
    gmNotes: yjsUpdateToMarkdown(context.gmNoteContent),
    pictures: context.pictureKeys ?? [],
    hidden: !row.shared_with_players,
    ...(Object.keys(app).length > 0 ? { app } : {}),
  };
}

function npcDocumentItemToNoteContents(item: NPCDocumentItem): {
  publicNoteContent: Uint8Array;
  gmNoteContent: Uint8Array;
} {
  return {
    publicNoteContent: markdownToYjsUpdate(item.description),
    gmNoteContent: markdownToYjsUpdate(item.gmNotes),
  };
}

function npcDocumentItemToColumns(
  item: NPCDocumentItem,
  context?: NPCFromDocumentContext
): Record<string, unknown> {
  return {
    name: item.name,
    image_filenames: context?.pictureFilenames ?? [],
    picture_ids: context?.pictureIds ?? [],
    icon: item.app?.icon ?? null,
    shared_with_players: !item.hidden,
    pronouns: item.pronouns ? item.pronouns : null,
    species: item.species ? item.species : null,
    last_location_id: item.lastSeenAt
      ? (context?.placeIdByKey?.get(item.lastSeenAt) ?? null)
      : null,
    character_connections: item.app?.characterConnections ?? {},
    character_bonds: item.app?.characterBonds ?? {},
    character_bond_progress: item.app?.characterBondProgress ?? {},
    rank: item.rank ?? null,
    callsign: item.callsign ? item.callsign : null,
    voice: item.voice ? item.voice : null,
  };
}

function npcGMDetailsDocumentItemToColumns(
  item: NPCDocumentItem
): Record<string, unknown> {
  return {
    goal: item.wants ? item.wants : null,
    role: item.role ? item.role : null,
    descriptor: item.descriptor ? item.descriptor : null,
    disposition: item.disposition ? item.disposition : null,
    activity: item.activity ? item.activity : null,
    first_look: item.firstLook ? item.firstLook : null,
    revealed_aspect: item.revealedAspect ? item.revealedAspect : null,
  };
}

/** The NPC kind's definition (#882). */
export const npcKindDefinition: NPCKindDefinition = {
  id: "npc",
  labels: { singular: "playset NPC", plural: "playset NPCs" },
  documentList: "npcs",
  table: PLAYSET_NPCS_TABLE,
  columns: PLAYSET_NPC_COLUMNS,
  worldTable: WORLD_NPCS_TABLE,
  worldColumns:
    "id,world_id,name,image_filenames,icon,shared_with_players,pronouns,species,last_location_id,character_connections,character_bonds,character_bond_progress,rank,callsign,voice,picture_ids,created_at,updated_at",
  readRow: readPlaysetNPCRow,
  inputToColumns: playsetNPCInputToColumns,
  createFailure: "Failed to create playset NPC.",
  updateFailure: "Failed to update playset NPC.",
  deleteFailure: "Failed to delete playset NPC.",
  notFoundMessage: "Playset NPC not found",
  references: [
    {
      documentField: "lastSeenAt",
      rowField: "last_location_id",
      targetKind: "place",
    },
    {
      documentField: "pictures",
      rowField: "picture_ids",
      targetKind: "picture",
    },
  ],
  pictureRowField: "image_filenames",
  hiddenField: { rowField: "shared_with_players", documentField: "hidden" },
  noteParentColumn: "npc_id",
  gmDetailsTable: PLAYSET_NPC_GM_DETAILS_TABLE,
  gmDetailsColumns: PLAYSET_NPC_GM_DETAILS_COLUMNS,
  worldGMDetailsTable: WORLD_NPC_GM_DETAILS_TABLE,
  worldGMDetailsColumns: PLAYSET_NPC_GM_DETAILS_COLUMNS,
  readGMDetailsRow: readPlaysetNPCGMDetailsRow,
  gmDetailsInputToColumns: playsetNPCGMDetailsInputToColumns,
  gmDetailsFromDocumentItem: npcGMDetailsDocumentItemToColumns,
  gmDetailsIdColumn: "npc_id",
  gmDetailsFailure: "Failed to save playset NPC GM details.",
  toDocumentItem: npcRowToDocumentItem,
  fromDocumentItem: npcDocumentItemToColumns,
  documentItemToNoteContents: npcDocumentItemToNoteContents,
};
