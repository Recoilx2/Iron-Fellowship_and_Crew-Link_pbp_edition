import JSZip from "jszip";
import { logError } from "functions/errorReference";
import { isRecord } from "functions/isRecord";
import { normalizeContentFilterSelection } from "functions/contentFilter";
import { refuseBadRandomTableRanges } from "api-calls/randomTableShared";
import { decodeNoteContent } from "api-calls/notes/noteContent";
import {
  noteDocumentStore,
  playsetNoteRef,
} from "api-calls/notes/noteDocument";
import {
  PLAYSET_EXPORT_SCHEMA_VERSION,
  playsetExportImagePath,
  type PlaysetExportItemKind,
} from "services/export/exporters/playsetFormat";
import { createPlayset } from "./createPlayset";
import { updatePlayset } from "./updatePlayset";
import { createPlaysetLocation } from "./createPlaysetLocation";
import { updatePlaysetLocation } from "./updatePlaysetLocation";
import { createPlaysetNPC } from "./createPlaysetNPC";
import { createPlaysetLore } from "./createPlaysetLore";
import { setPlaysetLocationGMDetails } from "./setPlaysetLocationGMDetails";
import { setPlaysetNPCGMDetails } from "./setPlaysetNPCGMDetails";
import { ensurePlaysetLocationNotes } from "./ensurePlaysetLocationNotes";
import { ensurePlaysetNPCNotes } from "./ensurePlaysetNPCNotes";
import { ensurePlaysetLoreNotes } from "./ensurePlaysetLoreNotes";
import { createPlaysetRandomTable } from "./playsetRandomTables";
import { createPlaysetPlotStep } from "./playsetPlotSteps";
import { uploadPlaysetImageBytes } from "./playsetImages";
import { deletePlayset } from "./deletePlayset";
import {
  MAX_FILE_SIZE,
  MAX_FILE_SIZE_LABEL,
} from "api-calls/storage/imageLimits";
import {
  readPlaysetLocationGMDetailsRow,
  readPlaysetLocationRow,
  readPlaysetLoreRow,
  readPlaysetNPCGMDetailsRow,
  readPlaysetNPCRow,
  readPlaysetPlotStepRow,
  readPlaysetRandomTableRow,
  type PlaysetLocationGMDetailsTableRow,
  type PlaysetLocationTableRow,
  type PlaysetLoreTableRow,
  type PlaysetNPCGMDetailsTableRow,
  type PlaysetNPCTableRow,
  type PlaysetPlotStepTableRow,
  type PlaysetRandomTableTableRow,
  type PlaysetTableRow,
} from "./_getRef";

/**
 * Imports a playset export zip (#385's format, schema version 1) as
 * a new playset owned by the caller (#386): every location, NPC,
 * lore entry, random table and plot step is created again under the
 * new playset, with ids remapped — parents, hex map cells, last
 * locations and note links name the copies, and a link naming
 * nothing in the file drops out, as the campaign copy does. GM
 * details, note contents (seeded through the Note document module)
 * and image files ride along. The original playset is untouched:
 * the import writes only with the importer's own rights, so the
 * importer becomes the new playset's creator.
 *
 * The zip is read and checked before anything is written: a file
 * that is not a zip, has no `playset.json`, names an unknown schema
 * version, holds a row that does not read as one, or lists an image
 * that is not in the zip (or not under its own item's folder) is
 * refused with the problem named and
 * nothing is created. A failure partway through the writes deletes
 * the half-imported playset (images first, then its rows) and fails
 * with a generic message; the failing step has already shown its
 * own.
 */
export async function importPlaysetZip(params: {
  zip: Blob | ArrayBuffer | Uint8Array;
}): Promise<PlaysetTableRow> {
  const parsed = await parsePlaysetZip(params.zip);

  let createdId: string | undefined;
  try {
    const created = await createPlayset({ name: parsed.name });
    createdId = created.id;
    const updated = await updatePlayset({
      playsetId: created.id,
      description: parsed.description,
      introduction: parsed.introduction,
      contentFilter: parsed.contentFilter,
    });

    const locationIds = await copyLocations(created.id, parsed.locations);
    await copyNPCs(created.id, parsed.npcs, locationIds);
    await copyLore(created.id, parsed.lore);
    await copyRandomTables(created.id, parsed.randomTables);
    await copyPlotSteps(created.id, parsed.plotSteps);

    return updated;
  } catch (e) {
    if (createdId) {
      try {
        await deletePlayset({ playsetId: createdId });
      } catch (cleanupError) {
        logError("importPlaysetZip cleanup", cleanupError);
      }
    }
    logError("importPlaysetZip", e);
    throw new Error("Failed to import this playset.");
  }
}

/**
 * Writes the locations in three passes: the copies first, with no
 * parent and no map (a parent or a hex map cell may name a location
 * that does not have its copy yet); then the parents and maps, now
 * that every copy exists; then each copy's GM details, notes and
 * images. Returns the old location ids mapped to the copies' ids.
 */
async function copyLocations(
  playsetId: string,
  locations: ParsedLocation[]
): Promise<Map<string, string>> {
  const locationIds = new Map<string, string>();
  for (const location of locations) {
    const row = location.row;
    const copy = await createPlaysetLocation({
      playsetId,
      name: row.name,
      parentLocationId: null,
      imageFilenames: row.image_filenames,
      icon: row.icon,
      sharedWithPlayers: row.shared_with_players,
      characterBonds: row.character_bonds,
      type: row.type,
      fields: row.fields,
      map: null,
      mapRows: row.map_rows,
      mapCols: row.map_cols,
      mapHexSize: row.map_hex_size,
      mapBackgroundImageFilename: row.map_background_image_filename,
      mapBackgroundImageFit: row.map_background_image_fit,
      mapStrokeColor: row.map_stroke_color,
      showMap: row.show_map,
    });
    locationIds.set(row.id, copy.id);
  }
  for (const location of locations) {
    const row = location.row;
    if (row.parent_location_id === null && row.map === null) {
      continue;
    }
    await updatePlaysetLocation({
      locationId: locationIds.get(row.id) as string,
      parentLocationId: row.parent_location_id
        ? (locationIds.get(row.parent_location_id) ?? null)
        : null,
      map: remapLocationMap(row.map, locationIds),
    });
  }
  for (const location of locations) {
    const newId = locationIds.get(location.row.id) as string;
    if (location.gmDetails) {
      await setPlaysetLocationGMDetails({
        locationId: newId,
        fields: location.gmDetails.fields,
        descriptor: location.gmDetails.descriptor,
        trouble: location.gmDetails.trouble,
        locationFeatures: location.gmDetails.location_features,
      });
    }
    await writeItemNotes({
      extras: location.extras,
      ensure: () =>
        ensurePlaysetLocationNotes({
          playsetId,
          locationId: newId,
        }),
    });
    await writeItemImages(playsetId, newId, location.extras);
  }
  return locationIds;
}

async function copyNPCs(
  playsetId: string,
  npcs: ParsedNPC[],
  locationIds: Map<string, string>
): Promise<void> {
  for (const npc of npcs) {
    const row = npc.row;
    const copy = await createPlaysetNPC({
      playsetId,
      name: row.name,
      imageFilenames: row.image_filenames,
      icon: row.icon,
      sharedWithPlayers: row.shared_with_players,
      pronouns: row.pronouns,
      species: row.species,
      lastLocationId: row.last_location_id
        ? (locationIds.get(row.last_location_id) ?? null)
        : null,
      characterConnections: row.character_connections,
      characterBonds: row.character_bonds,
      characterBondProgress: row.character_bond_progress,
      rank: row.rank,
      callsign: row.callsign,
      voice: row.voice,
    });
    if (npc.gmDetails) {
      await setPlaysetNPCGMDetails({
        npcId: copy.id,
        goal: npc.gmDetails.goal,
        role: npc.gmDetails.role,
        descriptor: npc.gmDetails.descriptor,
        disposition: npc.gmDetails.disposition,
        activity: npc.gmDetails.activity,
        firstLook: npc.gmDetails.first_look,
        revealedAspect: npc.gmDetails.revealed_aspect,
      });
    }
    await writeItemNotes({
      extras: npc.extras,
      ensure: () => ensurePlaysetNPCNotes({ playsetId, npcId: copy.id }),
    });
    await writeItemImages(playsetId, copy.id, npc.extras);
  }
}

async function copyLore(
  playsetId: string,
  entries: ParsedLore[]
): Promise<void> {
  for (const lore of entries) {
    const copy = await createPlaysetLore({
      playsetId,
      name: lore.row.name,
      imageFilenames: lore.row.image_filenames,
      icon: lore.row.icon,
      sharedWithPlayers: lore.row.shared_with_players,
      tags: lore.row.tags,
    });
    await writeItemNotes({
      extras: lore.extras,
      ensure: () => ensurePlaysetLoreNotes({ playsetId, loreId: copy.id }),
    });
    await writeItemImages(playsetId, copy.id, lore.extras);
  }
}

async function copyRandomTables(
  playsetId: string,
  tables: PlaysetRandomTableTableRow[]
): Promise<void> {
  for (const table of tables) {
    await createPlaysetRandomTable({
      playsetId,
      name: table.name,
      sharedWithPlayers: table.shared_with_players,
      dieSize: table.die_size,
      rows: table.rows,
    });
  }
}

async function copyPlotSteps(
  playsetId: string,
  steps: PlaysetPlotStepTableRow[]
): Promise<void> {
  for (const step of steps) {
    await createPlaysetPlotStep({
      playsetId,
      title: step.title,
      summary: step.summary,
      details: step.details,
      sortOrder: step.sort_order,
      done: step.done,
    });
  }
}

interface ParsedImage {
  filename: string;
  bytes: Uint8Array;
}

/** The most one playset export zip may weigh, in megabytes, checked before it is read. */
const MAX_PLAYSET_ZIP_SIZE_MB = 200;
/** {@link MAX_PLAYSET_ZIP_SIZE_MB} in bytes: the cap checked before the zip is read. */
export const MAX_PLAYSET_ZIP_SIZE = MAX_PLAYSET_ZIP_SIZE_MB * 1024 * 1024;
/** The cap as the refusal message names it, built from {@link MAX_PLAYSET_ZIP_SIZE_MB} so the two cannot drift. */
export const MAX_PLAYSET_ZIP_SIZE_LABEL = `${MAX_PLAYSET_ZIP_SIZE_MB} MB`;

interface ParsedItemExtras {
  /** Whether either note side was present in the export. */
  hasNotes: boolean;
  /** The public note's bytes to seed, or null when it held none. */
  publicNoteBytes: Uint8Array | null;
  gmNoteBytes: Uint8Array | null;
  images: ParsedImage[];
}

interface ParsedLocation {
  row: PlaysetLocationTableRow;
  gmDetails: PlaysetLocationGMDetailsTableRow | null;
  extras: ParsedItemExtras;
}

interface ParsedNPC {
  row: PlaysetNPCTableRow;
  gmDetails: PlaysetNPCGMDetailsTableRow | null;
  extras: ParsedItemExtras;
}

interface ParsedLore {
  row: PlaysetLoreTableRow;
  extras: ParsedItemExtras;
}

interface ParsedPlaysetZip {
  name: string;
  description: string;
  introduction: string;
  contentFilter: PlaysetTableRow["content_filter"];
  locations: ParsedLocation[];
  npcs: ParsedNPC[];
  lore: ParsedLore[];
  randomTables: PlaysetRandomTableTableRow[];
  plotSteps: PlaysetPlotStepTableRow[];
}

/**
 * Reads a hex map's cells with their location ids naming the
 * copies; ids naming no location of the export drop out, and cells
 * without a locationIds array ride along untouched.
 */
function remapLocationMap(
  map: PlaysetLocationTableRow["map"],
  locationIds: Map<string, string>
): PlaysetLocationTableRow["map"] {
  if (!map) {
    return map;
  }
  const remapped: Record<string, Record<string, unknown>> = {};
  for (const [rowKey, row] of Object.entries(map)) {
    if (!isRecord(row)) {
      remapped[rowKey] = row as Record<string, unknown>;
      continue;
    }
    const remappedRow: Record<string, unknown> = {};
    for (const [colKey, cell] of Object.entries(row)) {
      if (isRecord(cell) && Array.isArray(cell.locationIds)) {
        remappedRow[colKey] = {
          ...cell,
          locationIds: cell.locationIds
            .filter(
              (id): id is string =>
                typeof id === "string" && locationIds.has(id)
            )
            .map((id) => locationIds.get(id) as string),
        };
      } else {
        remappedRow[colKey] = cell;
      }
    }
    remapped[rowKey] = remappedRow;
  }
  return remapped;
}

async function writeItemNotes(params: {
  extras: ParsedItemExtras;
  ensure: () => Promise<{ publicNoteId: string; gmNoteId: string }>;
}): Promise<void> {
  if (!params.extras.hasNotes) {
    return;
  }
  const ids = await params.ensure();
  if (params.extras.publicNoteBytes) {
    await noteDocumentStore.writeSavedBytes(
      playsetNoteRef(ids.publicNoteId),
      params.extras.publicNoteBytes
    );
  }
  if (params.extras.gmNoteBytes) {
    await noteDocumentStore.writeSavedBytes(
      playsetNoteRef(ids.gmNoteId),
      params.extras.gmNoteBytes
    );
  }
}

async function writeItemImages(
  playsetId: string,
  itemId: string,
  extras: ParsedItemExtras
): Promise<void> {
  for (const image of extras.images) {
    await uploadPlaysetImageBytes(
      playsetId,
      itemId,
      image.filename,
      image.bytes
    );
  }
}

function requireArray(value: unknown, label: string): unknown[] {
  if (!Array.isArray(value)) {
    throw new Error(`playset.json is missing its ${label}.`);
  }
  return value;
}

function requireUniqueIds(ids: string[], label: string): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) {
      throw new Error(`playset.json has two ${label} with the same id: ${id}`);
    }
    seen.add(id);
  }
}

interface ParsedNoteSide {
  present: boolean;
  bytes: Uint8Array | null;
}

function parseNoteSide(value: unknown): ParsedNoteSide {
  if (value === null || value === undefined) {
    return { present: false, bytes: null };
  }
  if (!isRecord(value)) {
    throw new Error("playset.json has a note that could not be read.");
  }
  const { contentBase64 } = value;
  if (contentBase64 === null) {
    return { present: true, bytes: null };
  }
  if (typeof contentBase64 !== "string") {
    throw new Error("playset.json has a note that could not be read.");
  }
  try {
    return { present: true, bytes: decodeNoteContent(contentBase64) };
  } catch {
    throw new Error("playset.json has a note that could not be read.");
  }
}

async function parseItemExtras(
  item: Record<string, unknown>,
  zip: JSZip,
  kind: PlaysetExportItemKind,
  itemId: string,
  expectedImageFilenames: string[]
): Promise<ParsedItemExtras> {
  const publicNote = parseNoteSide(item.publicNote);
  const gmNote = parseNoteSide(item.gmOnlyNote);
  if (!Array.isArray(item.images)) {
    throw new Error("playset.json has an item whose images could not be read.");
  }
  // The exporter scopes each item's files under its own folder
  // (`images/<kind>/<itemId>/<filename>`), so a listed path must
  // sit there: a file naming another item's same-named image would
  // otherwise upload that item's bytes into this item's folder.
  const imagePrefix = playsetExportImagePath(kind, itemId, "");
  const images: ParsedImage[] = [];
  for (const path of item.images) {
    if (typeof path !== "string") {
      throw new Error(
        "playset.json has an item whose images could not be read."
      );
    }
    const filename = path.startsWith(imagePrefix)
      ? path.slice(imagePrefix.length)
      : "";
    if (!filename || filename.includes("/")) {
      throw new Error(
        `playset.json lists an image outside its own item folder: ${path}`
      );
    }
    const entry = zip.file(path);
    if (!entry || entry.dir) {
      throw new Error(
        `playset.json lists an image that is not in the zip: ${path}`
      );
    }
    // Refuse an oversized image before its bytes are read: the zip
    // directory carries each entry's uncompressed size (negative when
    // unknown, e.g. zip64), and a zip bomb must not decompress here.
    // JSZip's public API exposes no per-entry size without reading
    // (decompressing) the entry, so this reads the directory metadata
    // JSZip keeps on the entry itself (`_data.uncompressedSize`) --
    // the only place the declared size is available before decompression.
    const uncompressedSize = (
      entry as unknown as { _data?: { uncompressedSize?: number } }
    )._data?.uncompressedSize;
    if (
      typeof uncompressedSize === "number" &&
      uncompressedSize >= 0 &&
      uncompressedSize > MAX_FILE_SIZE
    ) {
      throw new Error(
        `playset.json lists an image over the ${MAX_FILE_SIZE_LABEL} limit: ${filename}`
      );
    }
    images.push({ filename, bytes: await entry.async("uint8array") });
  }
  // The row's own image names must be among the bundled files: a
  // file whose rows name images the zip does not carry would import
  // dangling references, so it refuses here instead.
  const bundled = new Set(images.map((image) => image.filename));
  for (const filename of expectedImageFilenames) {
    if (!bundled.has(filename)) {
      throw new Error(
        `playset.json lists an image that is not in the zip: ${filename}`
      );
    }
  }
  return {
    hasNotes: publicNote.present || gmNote.present,
    publicNoteBytes: publicNote.bytes,
    gmNoteBytes: gmNote.bytes,
    images,
  };
}

/**
 * Reads and checks the whole zip before anything is written, so a
 * broken file refuses with the problem named and creates nothing:
 * the document's rows must read as their table rows, every listed
 * image must be in the zip, and the note contents must decode.
 */
async function parsePlaysetZip(
  zipInput: Blob | ArrayBuffer | Uint8Array
): Promise<ParsedPlaysetZip> {
  // Refuse an oversized file before reading any of it: the cap is on
  // the input's own reported size, so nothing is decompressed first.
  const inputSize =
    typeof Blob !== "undefined" && zipInput instanceof Blob
      ? zipInput.size
      : (zipInput as ArrayBuffer | Uint8Array).byteLength;
  if (inputSize > MAX_PLAYSET_ZIP_SIZE) {
    throw new Error(
      `This playset zip is over the ${MAX_PLAYSET_ZIP_SIZE_LABEL} limit.`
    );
  }
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(zipInput);
  } catch (e) {
    throw new Error(
      `This playset zip could not be read: ${
        e instanceof Error ? e.message : String(e)
      }`
    );
  }
  // Only `playset.json` is read. The export's `manifest.json` (written
  // for every export kind: when it was made, the app version, the
  // categories and the source) holds nothing the import needs: the
  // playset's own `schemaVersion` sits in `playset.json`, which is the
  // version checked below, so a zip without a manifest imports the same.
  const playsetFile = zip.file("playset.json");
  if (!playsetFile || playsetFile.dir) {
    throw new Error(
      "This zip has no playset.json; it is not a playset export."
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(await playsetFile.async("string"));
  } catch (e) {
    throw new Error(
      `playset.json is not valid JSON: ${
        e instanceof Error ? e.message : String(e)
      }`
    );
  }
  if (!isRecord(parsed)) {
    throw new Error("playset.json is not a playset export.");
  }
  if (parsed.schemaVersion !== PLAYSET_EXPORT_SCHEMA_VERSION) {
    throw new Error(
      `Unsupported playset schema version: ${String(parsed.schemaVersion)}`
    );
  }
  if (!isRecord(parsed.playset)) {
    throw new Error("playset.json has no playset.");
  }
  const { name, description, introduction, content_filter } = parsed.playset;
  if (typeof name !== "string" || name.trim() === "") {
    throw new Error("playset.json has no playset name.");
  }
  if (
    (description !== undefined && typeof description !== "string") ||
    (introduction !== undefined && typeof introduction !== "string")
  ) {
    throw new Error("playset.json has a playset field that is not text.");
  }

  const locations: ParsedLocation[] = [];
  for (const value of requireArray(parsed.locations, "locations")) {
    if (!isRecord(value)) {
      throw new Error("playset.json has a location that could not be read.");
    }
    const row = readPlaysetLocationRow(value);
    if (!row || row.name.trim() === "") {
      throw new Error("playset.json has a location that could not be read.");
    }
    let gmDetails: PlaysetLocationGMDetailsTableRow | null = null;
    if (value.gmDetails !== null && value.gmDetails !== undefined) {
      const read = readPlaysetLocationGMDetailsRow(value.gmDetails);
      if (!read) {
        throw new Error("playset.json has GM details that could not be read.");
      }
      gmDetails = read;
    }
    locations.push({
      row,
      gmDetails,
      extras: await parseItemExtras(value, zip, "locations", row.id, [
        ...row.image_filenames,
        ...(row.map_background_image_filename
          ? [row.map_background_image_filename]
          : []),
      ]),
    });
  }
  requireUniqueIds(
    locations.map((location) => location.row.id),
    "locations"
  );

  const npcs: ParsedNPC[] = [];
  for (const value of requireArray(parsed.npcs, "NPCs")) {
    if (!isRecord(value)) {
      throw new Error("playset.json has an NPC that could not be read.");
    }
    const row = readPlaysetNPCRow(value);
    if (!row || row.name.trim() === "") {
      throw new Error("playset.json has an NPC that could not be read.");
    }
    let gmDetails: PlaysetNPCGMDetailsTableRow | null = null;
    if (value.gmDetails !== null && value.gmDetails !== undefined) {
      const read = readPlaysetNPCGMDetailsRow(value.gmDetails);
      if (!read) {
        throw new Error("playset.json has GM details that could not be read.");
      }
      gmDetails = read;
    }
    npcs.push({
      row,
      gmDetails,
      extras: await parseItemExtras(
        value,
        zip,
        "npcs",
        row.id,
        row.image_filenames
      ),
    });
  }
  requireUniqueIds(
    npcs.map((npc) => npc.row.id),
    "NPCs"
  );

  const lore: ParsedLore[] = [];
  for (const value of requireArray(parsed.lore, "lore")) {
    if (!isRecord(value)) {
      throw new Error("playset.json has a lore entry that could not be read.");
    }
    const row = readPlaysetLoreRow(value);
    if (!row || row.name.trim() === "") {
      throw new Error("playset.json has a lore entry that could not be read.");
    }
    lore.push({
      row,
      extras: await parseItemExtras(
        value,
        zip,
        "lore",
        row.id,
        row.image_filenames
      ),
    });
  }
  requireUniqueIds(
    lore.map((entry) => entry.row.id),
    "lore entries"
  );

  const randomTables: PlaysetRandomTableTableRow[] = [];
  for (const value of requireArray(parsed.randomTables, "random tables")) {
    const row = readPlaysetRandomTableRow(value);
    if (!row || row.name.trim() === "") {
      throw new Error(
        "playset.json has a random table that could not be read."
      );
    }
    refuseBadRandomTableRanges({ dieSize: row.die_size, rows: row.rows });
    randomTables.push(row);
  }

  const plotSteps: PlaysetPlotStepTableRow[] = [];
  for (const value of requireArray(parsed.plotSteps, "plot steps")) {
    const row = readPlaysetPlotStepRow(value);
    if (!row || row.title.trim() === "") {
      throw new Error("playset.json has a plot step that could not be read.");
    }
    plotSteps.push(row);
  }

  return {
    name: name.trim(),
    description: typeof description === "string" ? description : "",
    introduction: typeof introduction === "string" ? introduction : "",
    contentFilter: normalizeContentFilterSelection(content_filter),
    locations,
    npcs,
    lore,
    randomTables,
    plotSteps,
  };
}
