/**
 * The old playset export upgrade (#808, format section 11): a
 * `playset.json` with `schemaVersion: 1` — the export the app wrote
 * before the adventure package format — becomes the adventure
 * document, so the package reader can check and import it like any
 * package. Locations become places, NPCs stay NPCs (the goal becomes
 * `wants`), lore stays lore, random tables become tables, and plot
 * steps become one "Story" chapter with a scene per step. Every item
 * gets a readable key from its name by the format's key rule
 * (`slugKey`, numbered within its kind on repeats), and every
 * reference is rewritten from old ids to those keys: parents,
 * last-seen places, hex map cells and attached pictures. A reference
 * to an id that is not in the export is dropped, as the old importer
 * does. Pictures become library pictures attached to their item; a
 * location's map background becomes `hexMap.background` with
 * `kind: map`. A picture whose file is not in the package
 * (`filePaths`) is left out rather than referenced.
 *
 * The old shapes below are this module's own copy of the playset
 * export format as `src/services/export/exporters/exportPlayset.ts`
 * writes it today (row fields keep their stored names), so the
 * exporter can later be deleted without breaking the upgrade or its
 * test. Notes arrive as the stored Yjs bytes in base64; they are read
 * back to Markdown here. The browser converter that does this for
 * live notes builds a detached tiptap Editor, which plain Node
 * cannot, so this shared module reads the same stored bytes through
 * `y-prosemirror` — the library underneath that converter — and
 * serializes the note editor's nodes and marks itself.
 *
 * Pure, shared and Node-importable like the package reader: relative
 * `.ts` imports, erasable types only, no DOM.
 */
import { yDocToProsemirrorJSON } from "y-prosemirror";
import * as Y from "yjs";

import type {
  AdventureDocument,
  AdventureRank,
  ChapterDocument,
  ContentFilterDocument,
  HexCellDocument,
  HexMapDocument,
  LoreDocument,
  NpcDocument,
  PictureDocument,
  PlaceDocument,
  SceneDocument,
  TableDocument,
} from "./adventureDocument.ts";
import { numberedKey, slugKey } from "./bookSplitter.ts";
import { numericKeys } from "./numericKeys.ts";
import {
  readRandomTableRows,
  type RandomTableRow,
} from "./randomTableRanges.ts";

/** The old export's schema version this upgrade reads. */
export const PLAYSET_EXPORT_SCHEMA_VERSION = 1;

/** One note's stored Yjs bytes in base64; null where nothing is saved yet. */
export interface PlaysetExportNote {
  contentBase64: string | null;
}

/** The playset's content filter as the old export stored it. */
export interface PlaysetExportContentFilter {
  presetId?: string;
  lines?: string[];
}

/** One exported location: its stored row, GM details, both notes, images. */
export interface PlaysetExportLocation {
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
  gmDetails: {
    location_id: string;
    fields: Record<string, string> | null;
    descriptor: string | null;
    trouble: string | null;
    location_features: string | null;
    updated_at: string;
  } | null;
  publicNote: PlaysetExportNote | null;
  gmOnlyNote: PlaysetExportNote | null;
  /** Zip paths of this location's image files, map background included. */
  images: string[];
}

/** One exported NPC: its stored row, GM details, both notes, images. */
export interface PlaysetExportNPC {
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
  gmDetails: {
    npc_id: string;
    goal: string | null;
    role: string | null;
    descriptor: string | null;
    disposition: string | null;
    activity: string | null;
    first_look: string | null;
    revealed_aspect: string | null;
    updated_at: string;
  } | null;
  publicNote: PlaysetExportNote | null;
  gmOnlyNote: PlaysetExportNote | null;
  /** Zip paths of this NPC's image files. */
  images: string[];
}

/** One exported lore entry: its stored row, both notes, images. */
export interface PlaysetExportLore {
  id: string;
  playset_id: string;
  name: string;
  image_filenames: string[];
  icon: Record<string, unknown> | null;
  shared_with_players: boolean;
  tags: string[];
  created_at: string;
  updated_at: string;
  publicNote: PlaysetExportNote | null;
  gmOnlyNote: PlaysetExportNote | null;
  /** Zip paths of this lore entry's image files. */
  images: string[];
}

/** One exported random table: its stored row. */
export interface PlaysetExportRandomTable {
  id: string;
  playset_id: string;
  name: string;
  shared_with_players: boolean;
  die_size: number | null;
  rows: RandomTableRow[];
  created_at: string;
  updated_at: string;
}

/** One exported plot step: its stored row, in story order. */
export interface PlaysetExportPlotStep {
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

/** The old playset export document (`playset.json`, schema version 1). */
export interface PlaysetExportDocument {
  schemaVersion: typeof PLAYSET_EXPORT_SCHEMA_VERSION;
  playset: {
    id: string;
    name: string;
    description: string;
    introduction: string;
    content_filter: PlaysetExportContentFilter;
  };
  locations: PlaysetExportLocation[];
  npcs: PlaysetExportNPC[];
  lore: PlaysetExportLore[];
  randomTables: PlaysetExportRandomTable[];
  plotSteps: PlaysetExportPlotStep[];
}

/** What `upgradePlaysetExport` returns: the document, or the problems. */
export type UpgradePlaysetExportResult =
  | { document: AdventureDocument }
  | { problems: string[] };

const ADVENTURE_RANKS: readonly AdventureRank[] = [
  "troublesome",
  "dangerous",
  "formidable",
  "extreme",
  "epic",
];

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textField(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function recordOf(value: unknown): Record<string, unknown> | undefined {
  return isRecordValue(value) ? value : undefined;
}

function stringRecordOf(
  value: unknown
): Record<string, string> | undefined {
  if (!isRecordValue(value)) return undefined;
  const entries = Object.entries(value).filter(
    (entry): entry is [string, string] => typeof entry[1] === "string"
  );
  return Object.fromEntries(entries);
}

function rankOf(value: unknown): AdventureRank | undefined {
  return typeof value === "string" &&
    ADVENTURE_RANKS.includes(value as AdventureRank)
    ? (value as AdventureRank)
    : undefined;
}

/** The value as the old id it names, or undefined when it names none. */
function idOf(value: unknown): string | undefined {
  return typeof value === "string" && value !== "" ? value : undefined;
}

// --- Notes: stored Yjs bytes back to Markdown ----------------------------

interface PmMark {
  type?: unknown;
  attrs?: Record<string, unknown>;
}

interface PmNode {
  type?: unknown;
  text?: unknown;
  attrs?: Record<string, unknown>;
  marks?: PmMark[];
  content?: PmNode[];
}

function pmContent(node: PmNode): PmNode[] {
  return Array.isArray(node.content)
    ? node.content.filter((child) => isRecordValue(child))
    : [];
}

function pmTextWithMarks(text: string, marks: PmMark[]): string {
  // The browser converter escapes only angle brackets in text.
  const plain = text.replace(/</g, "&lt;").replace(/>/g, "&gt;");
  if (marks.some((mark) => mark.type === "code")) {
    return "`" + plain.replace(/`/g, "\\`") + "`";
  }
  let out = plain;
  for (const mark of marks) {
    if (mark.type === "bold") out = `**${out}**`;
    else if (mark.type === "italic") out = `*${out}*`;
    else if (mark.type === "strike") out = `~~${out}~~`;
    else if (mark.type === "link") {
      const href = mark.attrs?.href;
      if (typeof href === "string") out = `[${out}](${href})`;
    }
  }
  return out;
}

function pmInline(node: PmNode): string {
  if (typeof node.text === "string") {
    return pmTextWithMarks(node.text, node.marks ?? []);
  }
  if (node.type === "hardBreak") return "\\\n";
  return pmContent(node).map(pmInline).join("");
}

function pmPlainText(node: PmNode): string {
  if (typeof node.text === "string") return node.text;
  return pmContent(node).map(pmPlainText).join("");
}

function indentLines(text: string, prefix: string): string {
  return text
    .split("\n")
    .map((line) => (line === "" ? line : `${prefix}${line}`))
    .join("\n");
}

function pmListItem(node: PmNode, marker: string): string {
  const parts: string[] = [];
  for (const child of pmContent(node)) {
    const rendered = pmBlock(child);
    const isList =
      child.type === "bulletList" || child.type === "orderedList";
    parts.push(
      parts.length === 0 && !isList
        ? rendered
        : indentLines(rendered, "  ")
    );
  }
  return `${marker}${parts.join("\n")}`;
}

function pmBlock(node: PmNode): string {
  switch (node.type) {
    case "paragraph":
      return pmContent(node).map(pmInline).join("");
    case "heading": {
      const level =
        typeof node.attrs?.level === "number" && node.attrs.level >= 1
          ? Math.min(6, Math.floor(node.attrs.level))
          : 1;
      return `${"#".repeat(level)} ${pmContent(node).map(pmInline).join("")}`;
    }
    case "bulletList":
      return pmContent(node)
        .map((item) => pmListItem(item, "- "))
        .join("\n");
    case "orderedList": {
      const start =
        typeof node.attrs?.order === "number" && node.attrs.order >= 1
          ? Math.floor(node.attrs.order)
          : 1;
      return pmContent(node)
        .map((item, index) => pmListItem(item, `${start + index}. `))
        .join("\n");
    }
    case "blockquote":
      return indentLines(pmBlocks(pmContent(node)), "> ");
    case "codeBlock": {
      const language =
        typeof node.attrs?.language === "string" ? node.attrs.language : "";
      const text = pmContent(node).map(pmPlainText).join("");
      return `\`\`\`${language}\n${text}\n\`\`\``;
    }
    case "horizontalRule":
      return "---";
    case "hardBreak":
      return "\\\n";
    default:
      return pmBlocks(pmContent(node));
  }
}

function pmBlocks(content: PmNode[]): string {
  return content
    .map(pmBlock)
    .filter((block) => block !== "")
    .join("\n\n");
}

/** One note read back to Markdown; an absent or unreadable note is "". */
function noteMarkdown(note: unknown): string {
  const contentBase64 = recordOf(note)?.contentBase64;
  if (typeof contentBase64 !== "string" || contentBase64 === "") return "";
  let bytes: Uint8Array;
  try {
    const binary = atob(contentBase64);
    bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
  } catch {
    return "";
  }
  if (bytes.length === 0) return "";
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, bytes);
    const json = yDocToProsemirrorJSON(doc, "default") as PmNode;
    return pmBlocks(pmContent(json)).trim();
  } catch {
    return "";
  } finally {
    doc.destroy();
  }
}

// --- The upgrade -----------------------------------------------------------

/** Keys for one kind: from each item's name, numbered on repeats. */
function keysById(
  items: readonly Record<string, unknown>[],
  nameOf: (item: Record<string, unknown>) => string
): Map<string, string> {
  const taken = new Set<string>();
  const keys = new Map<string, string>();
  for (const item of items) {
    const id = textField(item, "id");
    const key = numberedKey(slugKey(nameOf(item)), taken);
    taken.add(key);
    if (id !== "") keys.set(id, key);
  }
  return keys;
}

function fileStem(path: string): string {
  const base = path.split("/").pop() ?? path;
  return base.replace(/\.[^.]*$/, "");
}

function pathBasename(path: string): string {
  return path.split("/").pop() ?? path;
}

/**
 * Upgrades one old `playset.json` document into the adventure
 * document. `filePaths` are the package's files: a picture is only
 * attached (and a map background only named) when its path is among
 * them. Rows that cannot be read as the old export's items — a
 * missing id or name, a duplicated id, a random table whose rows are
 * not roll ranges — come back as problems in the old importer's
 * words. Other fields are read tolerantly, as the reader reads a
 * manifest: a value of the wrong shape is treated as absent, and
 * the package checks that follow name whatever is still wrong.
 */
export function upgradePlaysetExport(
  playsetJson: unknown,
  filePaths: readonly string[]
): UpgradePlaysetExportResult {
  if (!isRecordValue(playsetJson)) {
    return { problems: ["playset.json is not an adventure export."] };
  }
  if (playsetJson.schemaVersion !== PLAYSET_EXPORT_SCHEMA_VERSION) {
    return {
      problems: [
        `playset.json: unsupported schema version ${String(playsetJson.schemaVersion)}.`,
      ],
    };
  }
  const playset = recordOf(playsetJson.playset);
  const adventureName = playset ? textField(playset, "name").trim() : "";
  if (!playset || adventureName === "") {
    return { problems: ["playset.json has no adventure name."] };
  }

  const problems: string[] = [];
  const requireList = (
    key: string,
    label: string,
    singular: string
  ): Record<string, unknown>[] => {
    const value = playsetJson[key];
    if (!Array.isArray(value)) {
      problems.push(`playset.json is missing its ${label}.`);
      return [];
    }
    const records: Record<string, unknown>[] = [];
    for (const entry of value) {
      if (isRecordValue(entry)) records.push(entry);
      else problems.push(`playset.json has a ${singular} that could not be read.`);
    }
    return records;
  };
  const locations = requireList("locations", "locations", "location");
  const npcs = requireList("npcs", "NPCs", "NPC");
  const lore = requireList("lore", "lore", "lore entry");
  const randomTables = requireList("randomTables", "random tables", "random table");
  const plotSteps = requireList("plotSteps", "plot steps", "plot step");

  const readable = (
    items: Record<string, unknown>[],
    field: "name" | "title",
    label: string
  ): void => {
    for (const item of items) {
      if (textField(item, "id") === "" || textField(item, field).trim() === "") {
        problems.push(`playset.json has a ${label} that could not be read.`);
      }
    }
  };
  readable(locations, "name", "location");
  readable(npcs, "name", "NPC");
  readable(lore, "name", "lore entry");
  readable(plotSteps, "title", "plot step");
  const uniqueIds = (
    items: Record<string, unknown>[],
    label: string
  ): void => {
    const seen = new Set<string>();
    for (const item of items) {
      const id = textField(item, "id");
      if (id === "") continue;
      if (seen.has(id)) {
        problems.push(`playset.json has two ${label} with the same id: ${id}`);
      }
      seen.add(id);
    }
  };
  uniqueIds(locations, "locations");
  uniqueIds(npcs, "NPCs");
  uniqueIds(lore, "lore entries");
  uniqueIds(randomTables, "random tables");
  for (const table of randomTables) {
    if (
      textField(table, "id") === "" ||
      textField(table, "name").trim() === "" ||
      readRandomTableRows(table.rows) === null
    ) {
      problems.push("playset.json has a random table that could not be read.");
    }
  }
  if (problems.length > 0) return { problems };

  const fileSet = new Set(filePaths);
  const pictures: PictureDocument[] = [];
  const pictureKeyByPath = new Map<string, string>();
  const takenPictureKeys = new Set<string>();
  const pictureFor = (path: string, kind: PictureDocument["kind"]): string | undefined => {
    if (!fileSet.has(path)) return undefined;
    const existing = pictureKeyByPath.get(path);
    if (existing !== undefined) return existing;
    const key = numberedKey(slugKey(fileStem(path)), takenPictureKeys);
    takenPictureKeys.add(key);
    pictureKeyByPath.set(path, key);
    pictures.push({ key, file: path, caption: "", tags: [], kind, hidden: true });
    return key;
  };

  /**
   * Pictures for one item's bundled images, keyed by file name; the
   * map background (when the item names one) is created as a map.
   */
  const itemPictures = (
    images: string[],
    backgroundFilename: string | undefined
  ): { keyByFilename: Map<string, string>; backgroundKey?: string } => {
    const byFilename = new Map<string, string>();
    for (const path of images) byFilename.set(pathBasename(path), path);
    const backgroundPath =
      backgroundFilename !== undefined
        ? byFilename.get(backgroundFilename)
        : undefined;
    const keyByFilename = new Map<string, string>();
    for (const path of images) {
      const key = pictureFor(path, path === backgroundPath ? "map" : "other");
      if (key !== undefined) keyByFilename.set(pathBasename(path), key);
    }
    return {
      keyByFilename,
      ...(backgroundPath !== undefined
        ? { backgroundKey: pictureKeyByPath.get(backgroundPath) }
        : {}),
    };
  };

  /** The keys of an item's own image files, in the row's order. */
  const imageKeysFor = (
    filenames: string[],
    keyByFilename: ReadonlyMap<string, string>
  ): string[] =>
    filenames
      .map((filename) => keyByFilename.get(filename))
      .filter((key): key is string => key !== undefined);

  const placeKeyById = keysById(locations, (item) => textField(item, "name"));
  const npcKeyById = keysById(npcs, (item) => textField(item, "name"));
  const loreKeyById = keysById(lore, (item) => textField(item, "name"));
  const tableKeyById = keysById(randomTables, (item) => textField(item, "name"));

  const places: PlaceDocument[] = locations.map((row) => {
    const key = placeKeyById.get(textField(row, "id")) as string;
    const gmDetails = recordOf(row.gmDetails);
    const backgroundFilename = idOf(row.map_background_image_filename);
    const { keyByFilename, backgroundKey } = itemPictures(
      stringList(row.images),
      backgroundFilename
    );
    const imageKeys = imageKeysFor(
      stringList(row.image_filenames),
      keyByFilename
    );

    const cells: HexCellDocument[] = [];
    const map = recordOf(row.map);
    if (map) {
      for (const rowIndex of numericKeys(map)) {
        const rowCells = recordOf(map[String(rowIndex)]);
        if (!rowCells) continue;
        for (const colIndex of numericKeys(rowCells)) {
          const cell = recordOf(rowCells[String(colIndex)]);
          if (!cell) continue;
          const type =
            cell.type === "location" || cell.type === "path"
              ? cell.type
              : undefined;
          const color =
            isRecordValue(cell.background) &&
            typeof cell.background.color === "string"
              ? cell.background.color
              : undefined;
          const cellPlaces = stringList(cell.locationIds)
            .map((placeId) => placeKeyById.get(placeId))
            .filter((placeKey): placeKey is string => placeKey !== undefined);
          if (type === undefined && color === undefined && cellPlaces.length === 0) {
            continue;
          }
          cells.push({
            row: rowIndex,
            col: colIndex,
            ...(type !== undefined ? { type } : {}),
            ...(color !== undefined ? { color } : {}),
            places: cellPlaces,
          });
        }
      }
    }

    const hasHexMap = [
      row.map,
      row.map_rows,
      row.map_cols,
      row.map_hex_size,
      row.map_background_image_filename,
      row.map_background_image_fit,
      row.map_stroke_color,
      row.show_map,
    ].some((value) => value !== null && value !== undefined);

    const numberOrUndefined = (value: unknown): number | undefined =>
      typeof value === "number" ? value : undefined;
    const backgroundFit =
      row.map_background_image_fit === "contain" ||
      row.map_background_image_fit === "cover"
        ? row.map_background_image_fit
        : undefined;
    const strokeColor =
      row.map_stroke_color === "light" || row.map_stroke_color === "dark"
        ? row.map_stroke_color
        : undefined;

    const hexMap: HexMapDocument | undefined = hasHexMap
      ? {
          ...(numberOrUndefined(row.map_rows) !== undefined
            ? { rows: numberOrUndefined(row.map_rows) }
            : {}),
          ...(numberOrUndefined(row.map_cols) !== undefined
            ? { cols: numberOrUndefined(row.map_cols) }
            : {}),
          ...(numberOrUndefined(row.map_hex_size) !== undefined
            ? { hexSize: numberOrUndefined(row.map_hex_size) }
            : {}),
          ...(backgroundKey !== undefined ? { background: backgroundKey } : {}),
          ...(backgroundFit !== undefined ? { backgroundFit } : {}),
          ...(strokeColor !== undefined ? { strokeColor } : {}),
          ...(typeof row.show_map === "boolean" ? { shown: row.show_map } : {}),
          cells,
        }
      : undefined;

    const app: Record<string, unknown> = {
      ...(typeof row.type === "string" && row.type !== ""
        ? { type: row.type }
        : {}),
      ...(recordOf(row.icon) ? { icon: recordOf(row.icon) } : {}),
      ...(stringRecordOf(row.fields) ? { fields: stringRecordOf(row.fields) } : {}),
      ...(stringRecordOf(gmDetails?.fields)
        ? { gmFields: stringRecordOf(gmDetails?.fields) }
        : {}),
      ...(isRecordValue(row.character_bonds) &&
      Object.keys(row.character_bonds).length > 0
        ? { characterBonds: { ...row.character_bonds } }
        : {}),
    };

    const parentId = idOf(row.parent_location_id);
    const parent =
      parentId !== undefined ? placeKeyById.get(parentId) : undefined;

    return {
      key,
      name: textField(row, "name"),
      ...(parent !== undefined ? { parent } : {}),
      description: noteMarkdown(row.publicNote),
      gmNotes: noteMarkdown(row.gmOnlyNote),
      descriptor: gmDetails ? textField(gmDetails, "descriptor") : "",
      trouble: gmDetails ? textField(gmDetails, "trouble") : "",
      features: gmDetails ? textField(gmDetails, "location_features") : "",
      pictures: imageKeys,
      ...(hexMap !== undefined ? { hexMap } : {}),
      hidden: row.shared_with_players !== true,
      ...(Object.keys(app).length > 0 ? { app } : {}),
    };
  });

  const npcsDocument: NpcDocument[] = npcs.map((row) => {
    const key = npcKeyById.get(textField(row, "id")) as string;
    const gmDetails = recordOf(row.gmDetails);
    const { keyByFilename } = itemPictures(stringList(row.images), undefined);
    const imageKeys = imageKeysFor(
      stringList(row.image_filenames),
      keyByFilename
    );
    const lastSeenId = idOf(row.last_location_id);
    const lastSeenAt =
      lastSeenId !== undefined ? placeKeyById.get(lastSeenId) : undefined;
    const rank = rankOf(row.rank);
    const icon = recordOf(row.icon);
    return {
      key,
      name: textField(row, "name"),
      ...(rank !== undefined ? { rank } : {}),
      role: gmDetails ? textField(gmDetails, "role") : "",
      wants: gmDetails ? textField(gmDetails, "goal") : "",
      voice: textField(row, "voice"),
      pronouns: textField(row, "pronouns"),
      species: textField(row, "species"),
      callsign: textField(row, "callsign"),
      descriptor: gmDetails ? textField(gmDetails, "descriptor") : "",
      disposition: gmDetails ? textField(gmDetails, "disposition") : "",
      activity: gmDetails ? textField(gmDetails, "activity") : "",
      firstLook: gmDetails ? textField(gmDetails, "first_look") : "",
      revealedAspect: gmDetails ? textField(gmDetails, "revealed_aspect") : "",
      ...(lastSeenAt !== undefined ? { lastSeenAt } : {}),
      description: noteMarkdown(row.publicNote),
      gmNotes: noteMarkdown(row.gmOnlyNote),
      pictures: imageKeys,
      hidden: row.shared_with_players !== true,
      ...(icon ? { app: { icon } } : {}),
    };
  });

  const loreDocument: LoreDocument[] = lore.map((row) => {
    const key = loreKeyById.get(textField(row, "id")) as string;
    const { keyByFilename } = itemPictures(stringList(row.images), undefined);
    const imageKeys = imageKeysFor(
      stringList(row.image_filenames),
      keyByFilename
    );
    const icon = recordOf(row.icon);
    return {
      key,
      name: textField(row, "name"),
      tags: stringList(row.tags),
      text: noteMarkdown(row.publicNote),
      gmNotes: noteMarkdown(row.gmOnlyNote),
      pictures: imageKeys,
      hidden: row.shared_with_players !== true,
      ...(icon ? { app: { icon } } : {}),
    };
  });

  const tables: TableDocument[] = randomTables.map((row) => ({
    key: tableKeyById.get(textField(row, "id")) as string,
    name: textField(row, "name"),
    die: typeof row.die_size === "number" ? row.die_size : 100,
    gmOnly: row.shared_with_players !== true,
    rows: readRandomTableRows(row.rows) as RandomTableRow[],
  }));

  const orderedSteps = plotSteps
    .map((step, index) => ({ step, index }))
    .sort((a, b) => {
      const orderA =
        typeof a.step.sort_order === "number" ? a.step.sort_order : 0;
      const orderB =
        typeof b.step.sort_order === "number" ? b.step.sort_order : 0;
      if (orderA !== orderB) return orderA - orderB;
      const createdA = textField(a.step, "created_at");
      const createdB = textField(b.step, "created_at");
      if (createdA !== createdB) return createdA < createdB ? -1 : 1;
      return a.index - b.index;
    })
    .map(({ step }) => step);

  const takenSceneKeys = new Set<string>();
  const scenes: SceneDocument[] = orderedSteps.map((step) => {
    const title = textField(step, "title");
    const key = numberedKey(slugKey(title), takenSceneKeys);
    takenSceneKeys.add(key);
    return {
      key,
      title,
      opening: "",
      stakes: "",
      intent: textField(step, "summary"),
      npcs: [],
      places: [],
      handouts: [],
      threats: [],
      pictures: [],
      notes: textField(step, "details"),
    };
  });
  const chapters: ChapterDocument[] =
    scenes.length > 0
      ? [{ key: "story", title: "Story", summary: "", scenes }]
      : [];

  const rawFilter = recordOf(playset.content_filter);
  const contentFilter: ContentFilterDocument | undefined = rawFilter
    ? {
        lines: stringList(rawFilter.lines),
        ...(typeof rawFilter.presetId === "string" && rawFilter.presetId !== ""
          ? { presetId: rawFilter.presetId }
          : {}),
      }
    : undefined;

  return {
    document: {
      formatVersion: 1,
      adventure: {
        name: adventureName,
        description: textField(playset, "description"),
        introduction: textField(playset, "introduction"),
        useSettingTruths: false,
        ...(contentFilter !== undefined ? { contentFilter } : {}),
      },
      books: [],
      pictures,
      places,
      npcs: npcsDocument,
      lore: loreDocument,
      tables,
      handouts: [],
      threats: [],
      chapters,
    },
  };
}
