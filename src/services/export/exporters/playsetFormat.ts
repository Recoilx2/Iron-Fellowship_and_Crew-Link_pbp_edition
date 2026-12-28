import type {
  PlaysetLocationGMDetailsTableRow,
  PlaysetLocationTableRow,
  PlaysetLoreTableRow,
  PlaysetNPCGMDetailsTableRow,
  PlaysetNPCTableRow,
  PlaysetPlotStepTableRow,
  PlaysetRandomTableTableRow,
  PlaysetTableRow,
} from "api-calls/playsets/_getRef";

/**
 * The playset file format (#385, schema version 1): `playset.json` in
 * the export zip holds the playset's own fields (name, description,
 * introduction and content filter), every location, NPC and lore
 * entry with their GM details and their public and GM-only notes as
 * the stored Yjs bytes in base64, every random table with its sharing
 * flag, and every plot step in story order. Image bytes travel as
 * files beside it, listed per item under `images`. Row fields keep
 * their stored names and ids, so the importer (#386) can remap ids and
 * links (parents, hex map cells, last locations, note links) without
 * guessing what a field meant; the importer becomes the new creator,
 * so the original creator is not carried.
 *
 * This module is the one place the exporter and the importer agree on
 * the format: neither imports the other.
 */
export const PLAYSET_EXPORT_SCHEMA_VERSION = 1;

export type PlaysetExportItemKind = "locations" | "npcs" | "lore";

export interface PlaysetExportNote {
  /** The note's stored Yjs bytes, base64; null where nothing is saved yet. */
  contentBase64: string | null;
}

export interface PlaysetExportLocation extends PlaysetLocationTableRow {
  gmDetails: PlaysetLocationGMDetailsTableRow | null;
  publicNote: PlaysetExportNote | null;
  gmOnlyNote: PlaysetExportNote | null;
  /** Zip paths of this location's image files, map background included. */
  images: string[];
}

export interface PlaysetExportNPC extends PlaysetNPCTableRow {
  gmDetails: PlaysetNPCGMDetailsTableRow | null;
  publicNote: PlaysetExportNote | null;
  gmOnlyNote: PlaysetExportNote | null;
  /** Zip paths of this NPC's image files. */
  images: string[];
}

export interface PlaysetExportLore extends PlaysetLoreTableRow {
  publicNote: PlaysetExportNote | null;
  gmOnlyNote: PlaysetExportNote | null;
  /** Zip paths of this lore entry's image files. */
  images: string[];
}

export interface PlaysetExportDocument {
  schemaVersion: typeof PLAYSET_EXPORT_SCHEMA_VERSION;
  playset: Pick<
    PlaysetTableRow,
    "id" | "name" | "description" | "introduction" | "content_filter"
  >;
  locations: PlaysetExportLocation[];
  npcs: PlaysetExportNPC[];
  lore: PlaysetExportLore[];
  randomTables: PlaysetRandomTableTableRow[];
  plotSteps: PlaysetPlotStepTableRow[];
}

/** One item's image files as they stand in the export zip. */
export function playsetExportImagePath(
  kind: PlaysetExportItemKind,
  itemId: string,
  filename: string
): string {
  return `images/${kind}/${itemId}/${filename}`;
}
