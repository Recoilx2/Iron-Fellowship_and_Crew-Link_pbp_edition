/**
 * Identifiers for the playsets table and, since #363, a playset's
 * locations with their GM details and notes and, since #364, its NPCs
 * likewise, plus their row shapes and row parsing: this module owns
 * the table names, what a row looks like and how a raw row is read.
 * The data layer is the only place that names the backend tables;
 * stores, pages and components stay backend-free.
 */

import { isRecord } from "functions/isRecord";

export const PLAYSETS_TABLE = "playsets";

/** One row of the playsets table (#389). */
export interface PlaysetTableRow {
  id: string;
  name: string;
  creator: string | null;
  description: string;
  introduction: string;
  created_at: string;
  updated_at: string;
}

/** Reads one playsets-table row, or undefined when it is not shaped like one. */
export function readPlaysetRow(value: unknown): PlaysetTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { id, name, creator, description, introduction, created_at, updated_at } =
    value;
  if (typeof id !== "string" || typeof name !== "string") {
    return undefined;
  }
  if (creator !== null && typeof creator !== "string") {
    return undefined;
  }
  if (typeof description !== "string" || typeof introduction !== "string") {
    return undefined;
  }
  if (typeof created_at !== "string" || typeof updated_at !== "string") {
    return undefined;
  }
  return {
    id,
    name,
    creator: creator as string | null,
    description,
    introduction,
    created_at,
    updated_at,
  };
}

export const PLAYSET_LOCATIONS_TABLE = "playset_locations";
export const PLAYSET_LOCATION_GM_DETAILS_TABLE =
  "playset_location_gm_details";
export const PLAYSET_NOTES_TABLE = "playset_notes";
export const PLAYSET_NOTE_CONTENTS_TABLE = "playset_note_contents";

export const PLAYSET_LOCATION_COLUMNS =
  "id,playset_id,name,parent_location_id,image_filenames,icon,shared_with_players,character_bonds,type,fields,map,map_rows,map_cols,map_hex_size,map_background_image_filename,map_background_image_fit,map_stroke_color,show_map,created_at,updated_at";
export const PLAYSET_LOCATION_GM_DETAILS_COLUMNS =
  "location_id,fields,descriptor,trouble,location_features,updated_at";
export const PLAYSET_NOTE_COLUMNS =
  "id,playset_id,location_id,npc_id,gm_only,created_at,updated_at";
export const PLAYSET_NPCS_TABLE = "playset_npcs";
export const PLAYSET_NPC_GM_DETAILS_TABLE = "playset_npc_gm_details";

export const PLAYSET_NPC_COLUMNS =
  "id,playset_id,name,image_filenames,icon,shared_with_players,pronouns,species,last_location_id,character_connections,character_bonds,character_bond_progress,rank,callsign,voice,created_at,updated_at";
export const PLAYSET_NPC_GM_DETAILS_COLUMNS =
  "npc_id,goal,role,descriptor,disposition,activity,first_look,revealed_aspect,updated_at";

/**
 * One row of the playset locations table (#363), mirroring a world
 * location row column for column, hex map included.
 */
export interface PlaysetLocationTableRow {
  id: string;
  playset_id: string;
  name: string;
  parent_location_id: string | null;
  image_filenames: string[];
  icon: Record<string, unknown> | null;
  shared_with_players: boolean;
  character_bonds: Record<string, boolean>;
  type: string | null;
  fields: Record<string, string> | null;
  map: Record<string, Record<string, unknown>> | null;
  map_rows: number | null;
  map_cols: number | null;
  map_hex_size: number | null;
  map_background_image_filename: string | null;
  map_background_image_fit: string | null;
  map_stroke_color: string | null;
  show_map: boolean | null;
  created_at: string;
  updated_at: string;
}

/** One row of the playset location GM details table (#363). */
export interface PlaysetLocationGMDetailsTableRow {
  location_id: string;
  fields: Record<string, string> | null;
  descriptor: string | null;
  trouble: string | null;
  location_features: string | null;
  updated_at: string;
}

/** One row of the playset notes table (#363): one public and one GM-only note per location or NPC (#364). */
export interface PlaysetNoteTableRow {
  id: string;
  playset_id: string;
  location_id: string | null;
  npc_id: string | null;
  gm_only: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * One row of the playset NPCs table (#364), mirroring a world NPC row
 * column for column, voice included.
 */
export interface PlaysetNPCTableRow {
  id: string;
  playset_id: string;
  name: string;
  image_filenames: string[];
  icon: Record<string, unknown> | null;
  shared_with_players: boolean;
  pronouns: string | null;
  species: string | null;
  last_location_id: string | null;
  character_connections: Record<string, boolean>;
  character_bonds: Record<string, boolean>;
  character_bond_progress: Record<string, number>;
  rank: string | null;
  callsign: string | null;
  voice: string | null;
  created_at: string;
  updated_at: string;
}

/** One row of the playset NPC GM details table (#364). */
export interface PlaysetNPCGMDetailsTableRow {
  npc_id: string;
  goal: string | null;
  role: string | null;
  descriptor: string | null;
  disposition: string | null;
  activity: string | null;
  first_look: string | null;
  revealed_aspect: string | null;
  updated_at: string;
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isNumberOrNull(value: unknown): value is number | null {
  return value === null || typeof value === "number";
}

function isBooleanOrNull(value: unknown): value is boolean | null {
  return value === null || typeof value === "boolean";
}

function isRecordOrNull(value: unknown): value is Record<string, unknown> | null {
  return value === null || isRecord(value);
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

/** Reads one playset_locations row, or undefined when it is not shaped like one. */
export function readPlaysetLocationRow(
  value: unknown
): PlaysetLocationTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    id,
    playset_id,
    name,
    parent_location_id,
    image_filenames,
    icon,
    shared_with_players,
    character_bonds,
    type,
    fields,
    map,
    map_rows,
    map_cols,
    map_hex_size,
    map_background_image_filename,
    map_background_image_fit,
    map_stroke_color,
    show_map,
    created_at,
    updated_at,
  } = value;
  if (
    typeof id !== "string" ||
    typeof playset_id !== "string" ||
    typeof name !== "string" ||
    !isStringOrNull(parent_location_id) ||
    !isStringArray(image_filenames) ||
    !isRecordOrNull(icon) ||
    typeof shared_with_players !== "boolean" ||
    !isRecord(character_bonds) ||
    !isStringOrNull(type) ||
    !isRecordOrNull(fields) ||
    !isRecordOrNull(map) ||
    !isNumberOrNull(map_rows) ||
    !isNumberOrNull(map_cols) ||
    !isNumberOrNull(map_hex_size) ||
    !isStringOrNull(map_background_image_filename) ||
    !isStringOrNull(map_background_image_fit) ||
    !isStringOrNull(map_stroke_color) ||
    !isBooleanOrNull(show_map) ||
    typeof created_at !== "string" ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return {
    id,
    playset_id,
    name,
    parent_location_id,
    image_filenames,
    icon,
    shared_with_players,
    character_bonds: character_bonds as Record<string, boolean>,
    type,
    fields: fields as Record<string, string> | null,
    map: map as Record<string, Record<string, unknown>> | null,
    map_rows,
    map_cols,
    map_hex_size,
    map_background_image_filename,
    map_background_image_fit,
    map_stroke_color,
    show_map,
    created_at,
    updated_at,
  };
}

/** Reads one playset_location_gm_details row, or undefined when it is not shaped like one. */
export function readPlaysetLocationGMDetailsRow(
  value: unknown
): PlaysetLocationGMDetailsTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { location_id, fields, descriptor, trouble, location_features, updated_at } =
    value;
  if (
    typeof location_id !== "string" ||
    !isRecordOrNull(fields) ||
    !isStringOrNull(descriptor) ||
    !isStringOrNull(trouble) ||
    !isStringOrNull(location_features) ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return {
    location_id,
    fields: fields as Record<string, string> | null,
    descriptor,
    trouble,
    location_features,
    updated_at,
  };
}

/** Reads one playset_notes row, or undefined when it is not shaped like one. */
export function readPlaysetNoteRow(
  value: unknown
): PlaysetNoteTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    id,
    playset_id,
    location_id,
    npc_id,
    gm_only,
    created_at,
    updated_at,
  } = value;
  if (
    typeof id !== "string" ||
    typeof playset_id !== "string" ||
    !isStringOrNull(location_id) ||
    !isStringOrNull(npc_id) ||
    typeof gm_only !== "boolean" ||
    typeof created_at !== "string" ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return {
    id,
    playset_id,
    location_id,
    npc_id,
    gm_only,
    created_at,
    updated_at,
  };
}

function isNumberRecord(value: unknown): value is Record<string, number> {
  return (
    isRecord(value) &&
    Object.values(value).every((item) => typeof item === "number")
  );
}

/** Reads one playset_npcs row, or undefined when it is not shaped like one. */
export function readPlaysetNPCRow(
  value: unknown
): PlaysetNPCTableRow | undefined {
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
    pronouns,
    species,
    last_location_id,
    character_connections,
    character_bonds,
    character_bond_progress,
    rank,
    callsign,
    voice,
    created_at,
    updated_at,
  } = value;
  if (
    typeof id !== "string" ||
    typeof playset_id !== "string" ||
    typeof name !== "string" ||
    !isStringArray(image_filenames) ||
    !isRecordOrNull(icon) ||
    typeof shared_with_players !== "boolean" ||
    !isStringOrNull(pronouns) ||
    !isStringOrNull(species) ||
    !isStringOrNull(last_location_id) ||
    !isRecord(character_connections) ||
    !isRecord(character_bonds) ||
    !isNumberRecord(character_bond_progress) ||
    !isStringOrNull(rank) ||
    !isStringOrNull(callsign) ||
    !isStringOrNull(voice) ||
    typeof created_at !== "string" ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return {
    id,
    playset_id,
    name,
    image_filenames,
    icon,
    shared_with_players,
    pronouns,
    species,
    last_location_id,
    character_connections: character_connections as Record<string, boolean>,
    character_bonds: character_bonds as Record<string, boolean>,
    character_bond_progress,
    rank,
    callsign,
    voice,
    created_at,
    updated_at,
  };
}

/** Reads one playset_npc_gm_details row, or undefined when it is not shaped like one. */
export function readPlaysetNPCGMDetailsRow(
  value: unknown
): PlaysetNPCGMDetailsTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    npc_id,
    goal,
    role,
    descriptor,
    disposition,
    activity,
    first_look,
    revealed_aspect,
    updated_at,
  } = value;
  if (
    typeof npc_id !== "string" ||
    !isStringOrNull(goal) ||
    !isStringOrNull(role) ||
    !isStringOrNull(descriptor) ||
    !isStringOrNull(disposition) ||
    !isStringOrNull(activity) ||
    !isStringOrNull(first_look) ||
    !isStringOrNull(revealed_aspect) ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return {
    npc_id,
    goal,
    role,
    descriptor,
    disposition,
    activity,
    first_look,
    revealed_aspect,
    updated_at,
  };
}

/**
 * The writable location fields, in the app's camelCase, shared by the
 * create and update calls (#363). A field left undefined is not sent;
 * null clears a nullable column.
 */
export interface PlaysetLocationInput {
  name?: string;
  parentLocationId?: string | null;
  imageFilenames?: string[];
  icon?: Record<string, unknown> | null;
  sharedWithPlayers?: boolean;
  characterBonds?: Record<string, boolean>;
  type?: string | null;
  fields?: Record<string, string> | null;
  map?: Record<string, Record<string, unknown>> | null;
  mapRows?: number | null;
  mapCols?: number | null;
  mapHexSize?: number | null;
  mapBackgroundImageFilename?: string | null;
  mapBackgroundImageFit?: string | null;
  mapStrokeColor?: string | null;
  showMap?: boolean | null;
}

const playsetLocationFieldToColumn: Record<
  keyof PlaysetLocationInput,
  string
> = {
  name: "name",
  parentLocationId: "parent_location_id",
  imageFilenames: "image_filenames",
  icon: "icon",
  sharedWithPlayers: "shared_with_players",
  characterBonds: "character_bonds",
  type: "type",
  fields: "fields",
  map: "map",
  mapRows: "map_rows",
  mapCols: "map_cols",
  mapHexSize: "map_hex_size",
  mapBackgroundImageFilename: "map_background_image_filename",
  mapBackgroundImageFit: "map_background_image_fit",
  mapStrokeColor: "map_stroke_color",
  showMap: "show_map",
};

/** The location columns one input names; fields left undefined stay unsent. */
export function playsetLocationInputToColumns(
  input: PlaysetLocationInput
): Record<string, unknown> {
  const columns: Record<string, unknown> = {};
  for (const field of Object.keys(playsetLocationFieldToColumn) as Array<
    keyof PlaysetLocationInput
  >) {
    const value = input[field];
    if (value !== undefined) {
      columns[playsetLocationFieldToColumn[field]] = value;
    }
  }
  return columns;
}

/** The writable GM details fields for one playset location (#363). */
export interface PlaysetLocationGMDetailsInput {
  fields?: Record<string, string> | null;
  descriptor?: string | null;
  trouble?: string | null;
  locationFeatures?: string | null;
}

/** The GM details columns one input names; fields left undefined stay unsent. */
export function playsetLocationGMDetailsInputToColumns(
  input: PlaysetLocationGMDetailsInput
): Record<string, unknown> {
  const columns: Record<string, unknown> = {};
  if (input.fields !== undefined) {
    columns.fields = input.fields;
  }
  if (input.descriptor !== undefined) {
    columns.descriptor = input.descriptor;
  }
  if (input.trouble !== undefined) {
    columns.trouble = input.trouble;
  }
  if (input.locationFeatures !== undefined) {
    columns.location_features = input.locationFeatures;
  }
  return columns;
}

/**
 * One note of a location as the Locations section reads it: its row
 * and its saved Yjs bytes (null where nothing is saved yet), read
 * through the Note document module like every other note's saved copy.
 */
export interface PlaysetLocationNoteView {
  note: PlaysetNoteTableRow;
  content: Uint8Array | null;
}

/** One playset location with everything the creator's Locations section shows (#363). */
export interface PlaysetLocationView {
  location: PlaysetLocationTableRow;
  gmDetails: PlaysetLocationGMDetailsTableRow | undefined;
  publicNote: PlaysetLocationNoteView | undefined;
  gmOnlyNote: PlaysetLocationNoteView | undefined;
}

/**
 * The writable NPC fields, in the app's camelCase, shared by the
 * create and update calls (#364). A field left undefined is not sent;
 * null clears a nullable column.
 */
export interface PlaysetNPCInput {
  name?: string;
  imageFilenames?: string[];
  icon?: Record<string, unknown> | null;
  sharedWithPlayers?: boolean;
  pronouns?: string | null;
  species?: string | null;
  lastLocationId?: string | null;
  characterConnections?: Record<string, boolean>;
  characterBonds?: Record<string, boolean>;
  characterBondProgress?: Record<string, number>;
  rank?: string | null;
  callsign?: string | null;
  voice?: string | null;
}

const playsetNPCFieldToColumn: Record<keyof PlaysetNPCInput, string> = {
  name: "name",
  imageFilenames: "image_filenames",
  icon: "icon",
  sharedWithPlayers: "shared_with_players",
  pronouns: "pronouns",
  species: "species",
  lastLocationId: "last_location_id",
  characterConnections: "character_connections",
  characterBonds: "character_bonds",
  characterBondProgress: "character_bond_progress",
  rank: "rank",
  callsign: "callsign",
  voice: "voice",
};

/** The NPC columns one input names; fields left undefined stay unsent. */
export function playsetNPCInputToColumns(
  input: PlaysetNPCInput
): Record<string, unknown> {
  const columns: Record<string, unknown> = {};
  for (const field of Object.keys(playsetNPCFieldToColumn) as Array<
    keyof PlaysetNPCInput
  >) {
    const value = input[field];
    if (value !== undefined) {
      columns[playsetNPCFieldToColumn[field]] = value;
    }
  }
  return columns;
}

/** The writable GM details fields for one playset NPC (#364). */
export interface PlaysetNPCGMDetailsInput {
  goal?: string | null;
  role?: string | null;
  descriptor?: string | null;
  disposition?: string | null;
  activity?: string | null;
  firstLook?: string | null;
  revealedAspect?: string | null;
}

/** The GM details columns one input names; fields left undefined stay unsent. */
export function playsetNPCGMDetailsInputToColumns(
  input: PlaysetNPCGMDetailsInput
): Record<string, unknown> {
  const columns: Record<string, unknown> = {};
  if (input.goal !== undefined) {
    columns.goal = input.goal;
  }
  if (input.role !== undefined) {
    columns.role = input.role;
  }
  if (input.descriptor !== undefined) {
    columns.descriptor = input.descriptor;
  }
  if (input.disposition !== undefined) {
    columns.disposition = input.disposition;
  }
  if (input.activity !== undefined) {
    columns.activity = input.activity;
  }
  if (input.firstLook !== undefined) {
    columns.first_look = input.firstLook;
  }
  if (input.revealedAspect !== undefined) {
    columns.revealed_aspect = input.revealedAspect;
  }
  return columns;
}

/**
 * One note of an NPC as the NPCs section reads it: its row and its
 * saved Yjs bytes (null where nothing is saved yet), read through the
 * Note document module like every other note's saved copy.
 */
export interface PlaysetNPCNoteView {
  note: PlaysetNoteTableRow;
  content: Uint8Array | null;
}

/** One playset NPC with everything the creator's NPCs section shows (#364). */
export interface PlaysetNPCView {
  npc: PlaysetNPCTableRow;
  gmDetails: PlaysetNPCGMDetailsTableRow | undefined;
  publicNote: PlaysetNPCNoteView | undefined;
  gmOnlyNote: PlaysetNPCNoteView | undefined;
}
