/**
 * Identifiers for the playsets table and, since #363, a playset's
 * locations with their GM details and notes and, since #364, its NPCs
 * likewise, since #365, its lore likewise, since #366, its random
 * tables and, since #367, its plot steps, plus their row shapes and row
 * parsing: this module owns the table names, what a row looks like
 * and how a raw row is read (the lore and random table kinds'
 * readers, mappers and tables live with their kind definitions
 * since #798 and are re-exported above; the place kind's definition
 * (#810) and the NPC kind's definition (#882) take their tables,
 * columns and readers from here, their one home). The data layer is the only
 * place that names the backend tables; stores, pages and components
 * stay backend-free.
 */

import { definedColumns } from "api-calls/definedColumns";
import {
  normalizeContentFilterSelection,
  type ContentFilterSelection,
} from "functions/contentFilter";
import { isNumberOrNull } from "functions/isNumberOrNull";
import { isRecord } from "functions/isRecord";
import { isStringArray } from "functions/isStringArray";
import type { PlaysetLoreTableRow } from "./adventureKinds/loreKind";

// The lore entry and random table kinds' tables, columns, row
// readers and input mappers live with their kind definitions
// (#798) and are re-exported here for the callers that read them
// from this module.
export {
  PLAYSET_LORE_COLUMNS,
  PLAYSET_LORE_TABLE,
  playsetLoreInputToColumns,
  readPlaysetLoreRow,
} from "./adventureKinds/loreKind";
export type {
  PlaysetLoreInput,
  PlaysetLoreTableRow,
} from "./adventureKinds/loreKind";
export {
  PLAYSET_RANDOM_TABLE_COLUMNS,
  PLAYSET_RANDOM_TABLES_TABLE,
  playsetRandomTableInputToColumns,
  readPlaysetRandomTableRow,
} from "./adventureKinds/randomTableKind";
export type {
  PlaysetRandomTableInput,
  PlaysetRandomTableTableRow,
} from "./adventureKinds/randomTableKind";

export const PLAYSETS_TABLE = "playsets";

/** The playsets-row columns every read selects. */
export const PLAYSET_ROW_COLUMNS =
  "id,name,creator,description,introduction,content_filter,suggested_ruleset_id,use_setting_truths,shared,archived_at,created_at,updated_at";

/**
 * A playset's content filter (#375): the selection shape campaigns
 * carry (#374), so starting a campaign from the playset copies it
 * across (#488). It hides matching ruleset content in pickers only;
 * content a character already has is never filtered (decision #396).
 * Reads normalize through normalizeContentFilterSelection, so a row
 * read without the column (an older select) also reads as {}.
 */
export type PlaysetContentFilter = ContentFilterSelection;

/** One row of the playsets table (#389). */
export interface PlaysetTableRow {
  id: string;
  name: string;
  creator: string | null;
  description: string;
  introduction: string;
  content_filter: PlaysetContentFilter;
  /**
   * The ruleset a new campaign from this adventure starts on by
   * default (#742), or null for no suggestion. A default, never
   * binding; export and import do not carry it yet.
   */
  suggested_ruleset_id: string | null;
  /**
   * Whether a campaign started from this adventure shows its
   * setting truths in the new world (#812): off by default, and
   * copied onto the world's own switch by the start function.
   */
  use_setting_truths: boolean;
  /**
   * Whether every other signed-in user reads this adventure and may
   * start a campaign from it (#828): off for every new adventure,
   * the imports included, on for the ones that existed when sharing
   * arrived, and written by the share switch.
   */
  shared: boolean;
  /**
   * When the adventure's creator archived it (#830), or null while
   * it is not archived: an archived adventure can't start a
   * campaign, and clearing the time lets it start again. Campaigns
   * already started from it keep working either way.
   */
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Reads one playsets-table row, or undefined when it is not shaped like one. */
export function readPlaysetRow(value: unknown): PlaysetTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    id,
    name,
    creator,
    description,
    introduction,
    content_filter,
    suggested_ruleset_id,
    use_setting_truths,
    shared,
    archived_at,
    created_at,
    updated_at,
  } = value;
  if (typeof id !== "string" || typeof name !== "string") {
    return undefined;
  }
  if (creator !== null && typeof creator !== "string") {
    return undefined;
  }
  if (typeof description !== "string" || typeof introduction !== "string") {
    return undefined;
  }
  // A read without the column (an older select) reads as no
  // suggestion, like content_filter's tolerance above; any other
  // non-text value refuses the row.
  if (
    suggested_ruleset_id !== undefined &&
    suggested_ruleset_id !== null &&
    typeof suggested_ruleset_id !== "string"
  ) {
    return undefined;
  }
  // A read without the column (an older select) reads as off, the
  // default an adventure starts with (#812); any other non-boolean
  // value refuses the row.
  if (
    use_setting_truths !== undefined &&
    typeof use_setting_truths !== "boolean"
  ) {
    return undefined;
  }
  // A read without the column (an older select) reads as private, the
  // default a new adventure starts with (#828); any other
  // non-boolean value refuses the row.
  if (shared !== undefined && typeof shared !== "boolean") {
    return undefined;
  }
  // A read without the column (an older select) reads as not
  // archived, the state a new adventure starts in (#830); any other
  // non-text, non-null value refuses the row.
  if (
    archived_at !== undefined &&
    archived_at !== null &&
    typeof archived_at !== "string"
  ) {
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
    content_filter: normalizeContentFilterSelection(content_filter),
    suggested_ruleset_id: (suggested_ruleset_id as string | null) ?? null,
    use_setting_truths:
      (use_setting_truths as boolean | undefined) ?? false,
    shared: (shared as boolean | undefined) ?? false,
    archived_at: (archived_at as string | null | undefined) ?? null,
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
  "id,playset_id,name,parent_location_id,image_filenames,icon,shared_with_players,character_bonds,type,fields,map,map_rows,map_cols,map_hex_size,map_background_image_filename,map_background_image_fit,map_stroke_color,show_map,picture_ids,map_background_picture_id,created_at,updated_at";
export const PLAYSET_LOCATION_GM_DETAILS_COLUMNS =
  "location_id,fields,descriptor,trouble,location_features,updated_at";
export const PLAYSET_NOTE_COLUMNS =
  "id,playset_id,location_id,npc_id,lore_id,gm_only,created_at,updated_at";
export const PLAYSET_NPCS_TABLE = "playset_npcs";
export const PLAYSET_NPC_GM_DETAILS_TABLE = "playset_npc_gm_details";

export const PLAYSET_NPC_COLUMNS =
  "id,playset_id,name,image_filenames,icon,shared_with_players,pronouns,species,last_location_id,character_connections,character_bonds,character_bond_progress,rank,callsign,voice,picture_ids,created_at,updated_at";
export const PLAYSET_NPC_GM_DETAILS_COLUMNS =
  "npc_id,goal,role,descriptor,disposition,activity,first_look,revealed_aspect,updated_at";
export const PLAYSET_PLOT_STEPS_TABLE = "playset_plot_steps";
export const PLAYSET_PLOT_STEP_COLUMNS =
  "id,playset_id,title,summary,details,sort_order,done,created_at,updated_at";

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
  /** The library pictures this place carries, in order (#820). */
  picture_ids: string[];
  /** The library picture this place uses as its hex map background (#820), or null for none. */
  map_background_picture_id: string | null;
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

/** One row of the playset notes table (#363): one public and one GM-only note per location, NPC (#364) or lore entry (#365). */
export interface PlaysetNoteTableRow {
  id: string;
  playset_id: string;
  location_id: string | null;
  npc_id: string | null;
  lore_id: string | null;
  gm_only: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * One row of the playset plot steps table (#367): an ordered step of
 * the story -- a title, a summary, GM-only details and a done flag.
 * The whole step is creator-only here, as it is GM-only in a world.
 */
export interface PlaysetPlotStepTableRow {
  id: string;
  playset_id: string;
  title: string;
  summary: string;
  details: string;
  sort_order: number;
  done: boolean;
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
  /** The library pictures this NPC carries, in order (#820). */
  picture_ids: string[];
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

function isBooleanOrNull(value: unknown): value is boolean | null {
  return value === null || typeof value === "boolean";
}

function isRecordOrNull(value: unknown): value is Record<string, unknown> | null {
  return value === null || isRecord(value);
}

/** A record whose values are all true or false, as character bonds are. */
function isBooleanRecord(value: unknown): value is Record<string, boolean> {
  return (
    isRecord(value) &&
    Object.values(value).every((item) => typeof item === "boolean")
  );
}

/** Null or a record whose values are all text, as a location's fields are. */
function isStringRecordOrNull(
  value: unknown
): value is Record<string, string> | null {
  return (
    value === null ||
    (isRecord(value) &&
      Object.values(value).every((item) => typeof item === "string"))
  );
}

/** Null or a record whose cells are all objects, as a hex map is. */
function isMapRecordOrNull(
  value: unknown
): value is Record<string, Record<string, unknown>> | null {
  return (
    value === null ||
    (isRecord(value) && Object.values(value).every((cell) => isRecord(cell)))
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
    picture_ids,
    map_background_picture_id,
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
    !isBooleanRecord(character_bonds) ||
    !isStringOrNull(type) ||
    !isStringRecordOrNull(fields) ||
    !isMapRecordOrNull(map) ||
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
  // A read without the columns (an older select or export) reads as no
  // library pictures yet (#820); any other non-array or non-id value
  // refuses the row.
  if (picture_ids !== undefined && !isStringArray(picture_ids)) {
    return undefined;
  }
  if (
    map_background_picture_id !== undefined &&
    map_background_picture_id !== null &&
    typeof map_background_picture_id !== "string"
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
    picture_ids: (picture_ids as string[] | undefined) ?? [],
    map_background_picture_id:
      (map_background_picture_id as string | null | undefined) ?? null,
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
    !isStringRecordOrNull(fields) ||
    !isStringOrNull(descriptor) ||
    !isStringOrNull(trouble) ||
    !isStringOrNull(location_features) ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return {
    location_id,
    fields,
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
    lore_id,
    gm_only,
    created_at,
    updated_at,
  } = value;
  if (
    typeof id !== "string" ||
    typeof playset_id !== "string" ||
    !isStringOrNull(location_id) ||
    !isStringOrNull(npc_id) ||
    !isStringOrNull(lore_id) ||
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
    lore_id,
    gm_only,
    created_at,
    updated_at,
  };
}

/** Reads one playset_plot_steps row, or undefined when it is not shaped like one. */
export function readPlaysetPlotStepRow(
  value: unknown
): PlaysetPlotStepTableRow | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const {
    id,
    playset_id,
    title,
    summary,
    details,
    sort_order,
    done,
    created_at,
    updated_at,
  } = value;
  if (
    typeof id !== "string" ||
    typeof playset_id !== "string" ||
    typeof title !== "string" ||
    typeof summary !== "string" ||
    typeof details !== "string" ||
    typeof sort_order !== "number" ||
    typeof done !== "boolean" ||
    typeof created_at !== "string" ||
    typeof updated_at !== "string"
  ) {
    return undefined;
  }
  return {
    id,
    playset_id,
    title,
    summary,
    details,
    sort_order,
    done,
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
    picture_ids,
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
    !isBooleanRecord(character_connections) ||
    !isBooleanRecord(character_bonds) ||
    !isNumberRecord(character_bond_progress) ||
    !isStringOrNull(rank) ||
    !isStringOrNull(callsign) ||
    !isStringOrNull(voice) ||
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
    pronouns,
    species,
    last_location_id,
    character_connections,
    character_bonds,
    character_bond_progress,
    rank,
    callsign,
    voice,
    picture_ids: (picture_ids as string[] | undefined) ?? [],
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

/**
 * The columns one input names under a field-to-column map; fields
 * left undefined stay unsent, null clears a nullable column. Shared
 * by every playset item's input mappers (#364 review).
 */
export function definedPlaysetColumns(
  input: Record<string, unknown>,
  fieldToColumn: Record<string, string>
): Record<string, unknown> {
  return definedColumns(input, fieldToColumn);
}

/** The location columns one input names; fields left undefined stay unsent. */
export function playsetLocationInputToColumns(
  input: PlaysetLocationInput
): Record<string, unknown> {
  return definedPlaysetColumns(
    input as Record<string, unknown>,
    playsetLocationFieldToColumn
  );
}

/** The writable GM details fields for one playset location (#363). */
export interface PlaysetLocationGMDetailsInput {
  fields?: Record<string, string> | null;
  descriptor?: string | null;
  trouble?: string | null;
  locationFeatures?: string | null;
}

const playsetLocationGMDetailsFieldToColumn: Record<
  keyof PlaysetLocationGMDetailsInput,
  string
> = {
  fields: "fields",
  descriptor: "descriptor",
  trouble: "trouble",
  locationFeatures: "location_features",
};

/** The GM details columns one input names; fields left undefined stay unsent. */
export function playsetLocationGMDetailsInputToColumns(
  input: PlaysetLocationGMDetailsInput
): Record<string, unknown> {
  return definedPlaysetColumns(
    input as Record<string, unknown>,
    playsetLocationGMDetailsFieldToColumn
  );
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
  return definedPlaysetColumns(
    input as Record<string, unknown>,
    playsetNPCFieldToColumn
  );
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

const playsetNPCGMDetailsFieldToColumn: Record<
  keyof PlaysetNPCGMDetailsInput,
  string
> = {
  goal: "goal",
  role: "role",
  descriptor: "descriptor",
  disposition: "disposition",
  activity: "activity",
  firstLook: "first_look",
  revealedAspect: "revealed_aspect",
};

/** The GM details columns one input names; fields left undefined stay unsent. */
export function playsetNPCGMDetailsInputToColumns(
  input: PlaysetNPCGMDetailsInput
): Record<string, unknown> {
  return definedPlaysetColumns(
    input as Record<string, unknown>,
    playsetNPCGMDetailsFieldToColumn
  );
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

/**
 * One note of a lore entry as the Lore section reads it: its row and
 * its saved Yjs bytes (null where nothing is saved yet), read through
 * the Note document module like every other note's saved copy.
 */
export interface PlaysetLoreNoteView {
  note: PlaysetNoteTableRow;
  content: Uint8Array | null;
}

/** One playset lore entry with everything the creator's Lore section shows (#365). */
export interface PlaysetLoreView {
  lore: PlaysetLoreTableRow;
  publicNote: PlaysetLoreNoteView | undefined;
  gmOnlyNote: PlaysetLoreNoteView | undefined;
}

/**
 * The writable plot step fields, in the app's camelCase, shared by
 * the create and update calls (#367). A field left undefined is not
 * sent.
 */
export interface PlaysetPlotStepInput {
  title?: string;
  summary?: string;
  details?: string;
  sortOrder?: number;
  done?: boolean;
}

const playsetPlotStepFieldToColumn: Record<keyof PlaysetPlotStepInput, string> =
  {
    title: "title",
    summary: "summary",
    details: "details",
    sortOrder: "sort_order",
    done: "done",
  };

/** The plot step columns one input names; fields left undefined stay unsent. */
export function playsetPlotStepInputToColumns(
  input: PlaysetPlotStepInput
): Record<string, unknown> {
  return definedPlaysetColumns(
    input as Record<string, unknown>,
    playsetPlotStepFieldToColumn
  );
}
