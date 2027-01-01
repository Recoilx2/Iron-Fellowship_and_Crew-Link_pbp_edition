import {
  WORLD_LOCATION_GM_DETAILS_TABLE,
  WORLD_LOCATIONS_TABLE,
} from "api-calls/world/locations/_getRef";
import { isRecord } from "functions/isRecord";
import { markdownToYjsUpdate } from "services/export/markdownToYjs";
import { yjsUpdateToMarkdown } from "services/export/yjsToMarkdown";
import {
  PLAYSET_LOCATION_COLUMNS,
  PLAYSET_LOCATION_GM_DETAILS_COLUMNS,
  PLAYSET_LOCATION_GM_DETAILS_TABLE,
  PLAYSET_LOCATIONS_TABLE,
  playsetLocationGMDetailsInputToColumns,
  playsetLocationInputToColumns,
  readPlaysetLocationGMDetailsRow,
  readPlaysetLocationRow,
  type PlaysetLocationGMDetailsInput,
  type PlaysetLocationGMDetailsTableRow,
  type PlaysetLocationInput,
  type PlaysetLocationTableRow,
} from "../_getRef";
import { numericKeys } from "../../../../supabase/functions/shared/numericKeys";
import type { AdventureKindDefinition } from "./kindDefinition";

/**
 * The place kind (#363, definition #810): places are locations, as
 * the app has always called them. Its playset and world tables,
 * their GM details tables, columns, row readers and input mappers
 * stay in the shared row readers (`../_getRef.ts`), their one home,
 * and are taken from there — never copied. This module adds how a
 * place row with its GM details and its public and GM-only notes
 * maps to and from its adventure-package document item
 * (`docs/adventure-package.md` section 5.4). Notes convert with the
 * existing Markdown converters, never a new one. Hex map cells keep
 * the app's stored shape in rows; only the document side is a cell
 * list naming places by key.
 */

/** One hex map cell as the adventure package document lists it (section 5.4). */
export interface PlaceHexCellDocumentItem {
  row: number;
  col: number;
  type?: string;
  /** The cell's background colour, held nested in a stored cell. */
  color?: string;
  /** Keys of the places shown on a location cell. */
  places: string[];
}

/** One place's hex map as the adventure package document lists it (section 5.4). */
export interface PlaceHexMapDocumentItem {
  rows?: number;
  cols?: number;
  hexSize?: number;
  /** Key of the map's background picture. */
  background?: string;
  backgroundFit?: string;
  strokeColor?: string;
  shown?: boolean;
  cells: PlaceHexCellDocumentItem[];
}

/** One place as the adventure package document lists it (section 5.4). */
export interface PlaceDocumentItem {
  key: string;
  name: string;
  /** Key of the place this one sits inside. */
  parent?: string;
  /** The public note as Markdown; players see it. */
  description: string;
  /** The GM-only note as Markdown. */
  gmNotes: string;
  descriptor: string;
  trouble: string;
  features: string;
  /** Keys of the pictures this place carries. */
  pictures: string[];
  hexMap?: PlaceHexMapDocumentItem;
  hidden: boolean;
  /**
   * App-only values (the place's location type, its icon, its custom
   * fields, its GM details' custom fields and its character bonds —
   * the last being app state no document field names).
   */
  app?: {
    type?: string;
    icon?: Record<string, unknown>;
    fields?: Record<string, string>;
    gmFields?: Record<string, string>;
    characterBonds?: Record<string, boolean>;
  };
}

/** What a place row needs beside itself to become a document item. */
export interface PlaceToDocumentContext {
  row: PlaysetLocationTableRow;
  gmDetails?: PlaysetLocationGMDetailsTableRow | null;
  key: string;
  publicNoteContent?: Uint8Array | null;
  gmNoteContent?: Uint8Array | null;
  pictureKeys?: string[];
  backgroundPictureKey?: string | null;
  /** Place ids to document keys, for the parent and the hex map cells. */
  placeKeyById?: ReadonlyMap<string, string>;
}

/** What a place document item needs beside itself to become columns. */
export interface PlaceFromDocumentContext {
  /** The library pictures its picture keys resolved to, in order. */
  pictureIds?: string[];
  /** The library picture its hex map background key resolved to. */
  backgroundPictureId?: string | null;
  /** The stored image filenames its picture keys resolved to, in order. */
  pictureFilenames?: string[];
  backgroundPictureFilename?: string | null;
  /** Place keys to ids, for the parent and the hex map cells. */
  placeIdByKey?: ReadonlyMap<string, string>;
}

/** The place kind's definition, with the GM details the shared shape has no slot for. */
export interface PlaceKindDefinition extends AdventureKindDefinition<
  PlaysetLocationTableRow,
  PlaysetLocationInput,
  PlaceDocumentItem,
  PlaceToDocumentContext,
  PlaceFromDocumentContext
> {
  gmDetailsTable: string;
  gmDetailsColumns: string;
  worldGMDetailsTable: string;
  worldGMDetailsColumns: string;
  readGMDetailsRow: (
    value: unknown
  ) => PlaysetLocationGMDetailsTableRow | undefined;
  gmDetailsInputToColumns: (
    input: PlaysetLocationGMDetailsInput
  ) => Record<string, unknown>;
  /** How a document item's GM details become GM details columns. */
  gmDetailsFromDocumentItem: (
    item: PlaceDocumentItem
  ) => Record<string, unknown>;
  gmDetailsIdColumn: string;
  gmDetailsFailure: string;
}

function storedCellColor(cell: Record<string, unknown>): string | undefined {
  const background = cell.background;
  if (isRecord(background) && typeof background.color === "string") {
    return background.color;
  }
  return undefined;
}

function placeRowToDocumentItem(
  context: PlaceToDocumentContext
): PlaceDocumentItem {
  const { row, key } = context;
  const gmDetails = context.gmDetails ?? undefined;

  const cells: PlaceHexCellDocumentItem[] = [];
  if (row.map) {
    for (const rowIndex of numericKeys(row.map)) {
      const rowCells = row.map[String(rowIndex)];
      if (!isRecord(rowCells)) {
        continue;
      }
      for (const colIndex of numericKeys(rowCells)) {
        const cell = rowCells[String(colIndex)];
        if (!isRecord(cell)) {
          continue;
        }
        const locationIds = Array.isArray(cell.locationIds)
          ? cell.locationIds.filter(
              (id): id is string => typeof id === "string"
            )
          : [];
        const color = storedCellColor(cell);
        cells.push({
          row: rowIndex,
          col: colIndex,
          ...(typeof cell.type === "string" ? { type: cell.type } : {}),
          ...(color ? { color } : {}),
          places: locationIds
            .map((id) => context.placeKeyById?.get(id))
            .filter((placeKey): placeKey is string => placeKey !== undefined),
        });
      }
    }
  }

  const hasHexMap =
    row.map !== null ||
    row.map_rows !== null ||
    row.map_cols !== null ||
    row.map_hex_size !== null ||
    row.map_background_image_filename !== null ||
    row.map_background_image_fit !== null ||
    row.map_stroke_color !== null ||
    row.show_map !== null;

  const app: NonNullable<PlaceDocumentItem["app"]> = {
    ...(row.type !== null ? { type: row.type } : {}),
    ...(row.icon ? { icon: row.icon } : {}),
    ...(row.fields ? { fields: { ...row.fields } } : {}),
    ...(gmDetails?.fields ? { gmFields: { ...gmDetails.fields } } : {}),
    ...(Object.keys(row.character_bonds).length > 0
      ? { characterBonds: { ...row.character_bonds } }
      : {}),
  };

  return {
    key,
    name: row.name,
    ...(row.parent_location_id &&
    context.placeKeyById?.has(row.parent_location_id)
      ? { parent: context.placeKeyById.get(row.parent_location_id) }
      : {}),
    description: yjsUpdateToMarkdown(context.publicNoteContent),
    gmNotes: yjsUpdateToMarkdown(context.gmNoteContent),
    descriptor: gmDetails?.descriptor ?? "",
    trouble: gmDetails?.trouble ?? "",
    features: gmDetails?.location_features ?? "",
    pictures: context.pictureKeys ?? [],
    ...(hasHexMap
      ? {
          hexMap: {
            ...(row.map_rows !== null ? { rows: row.map_rows } : {}),
            ...(row.map_cols !== null ? { cols: row.map_cols } : {}),
            ...(row.map_hex_size !== null
              ? { hexSize: row.map_hex_size }
              : {}),
            ...(row.map_background_image_filename &&
            context.backgroundPictureKey
              ? { background: context.backgroundPictureKey }
              : {}),
            ...(row.map_background_image_fit !== null
              ? { backgroundFit: row.map_background_image_fit }
              : {}),
            ...(row.map_stroke_color !== null
              ? { strokeColor: row.map_stroke_color }
              : {}),
            ...(row.show_map !== null ? { shown: row.show_map } : {}),
            cells,
          },
        }
      : {}),
    hidden: !row.shared_with_players,
    ...(Object.keys(app).length > 0 ? { app } : {}),
  };
}

function placeDocumentItemToNoteContents(item: PlaceDocumentItem): {
  publicNoteContent: Uint8Array;
  gmNoteContent: Uint8Array;
} {
  return {
    publicNoteContent: markdownToYjsUpdate(item.description),
    gmNoteContent: markdownToYjsUpdate(item.gmNotes),
  };
}

function placeDocumentItemToStoredMap(
  item: PlaceDocumentItem,
  context?: PlaceFromDocumentContext
): Record<string, Record<string, Record<string, unknown>>> | null {
  if (!item.hexMap) {
    return null;
  }
  const map: Record<string, Record<string, Record<string, unknown>>> = {};
  for (const cell of item.hexMap.cells) {
    const locationIds = (cell.places ?? [])
      .map((placeKey) => context?.placeIdByKey?.get(placeKey))
      .filter((id): id is string => id !== undefined);
    const stored: Record<string, unknown> = {
      ...(cell.type ? { type: cell.type } : {}),
      ...(cell.color ? { background: { color: cell.color } } : {}),
      ...(locationIds.length > 0 ? { locationIds } : {}),
    };
    const rowKey = String(cell.row);
    map[rowKey] = { ...(map[rowKey] ?? {}), [String(cell.col)]: stored };
  }
  return map;
}

function placeDocumentItemToColumns(
  item: PlaceDocumentItem,
  context?: PlaceFromDocumentContext
): Record<string, unknown> {
  return {
    name: item.name,
    parent_location_id: item.parent
      ? (context?.placeIdByKey?.get(item.parent) ?? null)
      : null,
    image_filenames: context?.pictureFilenames ?? [],
    picture_ids: context?.pictureIds ?? [],
    map_background_picture_id: context?.backgroundPictureId ?? null,
    icon: item.app?.icon ?? null,
    shared_with_players: !item.hidden,
    character_bonds: item.app?.characterBonds ?? {},
    type: item.app?.type ?? null,
    fields: item.app?.fields ?? null,
    map: placeDocumentItemToStoredMap(item, context),
    map_rows: item.hexMap?.rows ?? null,
    map_cols: item.hexMap?.cols ?? null,
    map_hex_size: item.hexMap?.hexSize ?? null,
    map_background_image_filename:
      context?.backgroundPictureFilename ?? null,
    map_background_image_fit: item.hexMap?.backgroundFit ?? null,
    map_stroke_color: item.hexMap?.strokeColor ?? null,
    show_map: item.hexMap?.shown ?? null,
  };
}

function placeGMDetailsDocumentItemToColumns(
  item: PlaceDocumentItem
): Record<string, unknown> {
  return {
    fields: item.app?.gmFields ?? null,
    descriptor: item.descriptor ? item.descriptor : null,
    trouble: item.trouble ? item.trouble : null,
    location_features: item.features ? item.features : null,
  };
}

/** The place kind's definition (#810). */
export const placeKindDefinition: PlaceKindDefinition = {
  id: "place",
  labels: { singular: "playset location", plural: "playset locations" },
  documentList: "places",
  table: PLAYSET_LOCATIONS_TABLE,
  columns: PLAYSET_LOCATION_COLUMNS,
  worldTable: WORLD_LOCATIONS_TABLE,
  worldColumns:
    "id,world_id,name,parent_location_id,image_filenames,icon,shared_with_players,character_bonds,type,fields,map,map_rows,map_cols,map_hex_size,map_background_image_filename,map_background_image_fit,map_stroke_color,show_map,picture_ids,map_background_picture_id,created_at,updated_at",
  readRow: readPlaysetLocationRow,
  inputToColumns: playsetLocationInputToColumns,
  createFailure: "Failed to create playset location.",
  updateFailure: "Failed to update playset location.",
  deleteFailure: "Failed to delete playset location.",
  notFoundMessage: "Playset location not found",
  references: [
    {
      documentField: "parent",
      rowField: "parent_location_id",
      targetKind: "place",
    },
    {
      documentField: "hexMap.cells[].places",
      rowField: "map",
      targetKind: "place",
    },
    {
      documentField: "pictures",
      rowField: "picture_ids",
      targetKind: "picture",
    },
    {
      documentField: "hexMap.background",
      rowField: "map_background_picture_id",
      targetKind: "picture",
    },
  ],
  pictureRowField: "image_filenames",
  hiddenField: { rowField: "shared_with_players", documentField: "hidden" },
  noteParentColumn: "location_id",
  gmDetailsTable: PLAYSET_LOCATION_GM_DETAILS_TABLE,
  gmDetailsColumns: PLAYSET_LOCATION_GM_DETAILS_COLUMNS,
  worldGMDetailsTable: WORLD_LOCATION_GM_DETAILS_TABLE,
  worldGMDetailsColumns: PLAYSET_LOCATION_GM_DETAILS_COLUMNS,
  readGMDetailsRow: readPlaysetLocationGMDetailsRow,
  gmDetailsInputToColumns: playsetLocationGMDetailsInputToColumns,
  gmDetailsFromDocumentItem: placeGMDetailsDocumentItemToColumns,
  gmDetailsIdColumn: "location_id",
  gmDetailsFailure: "Failed to save playset location GM details.",
  toDocumentItem: placeRowToDocumentItem,
  fromDocumentItem: placeDocumentItemToColumns,
  documentItemToNoteContents: placeDocumentItemToNoteContents,
};
