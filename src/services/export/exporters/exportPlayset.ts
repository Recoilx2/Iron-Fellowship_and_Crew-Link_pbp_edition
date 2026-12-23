import { getPlaysetRow } from "api-calls/playsets/getPlaysetRow";
import { listPlaysetLocations } from "api-calls/playsets/listPlaysetLocations";
import { listPlaysetNPCs } from "api-calls/playsets/listPlaysetNPCs";
import { listPlaysetLore } from "api-calls/playsets/listPlaysetLore";
import { listPlaysetRandomTables } from "api-calls/playsets/playsetRandomTables";
import { listPlaysetPlotSteps } from "api-calls/playsets/playsetPlotSteps";
import { downloadPlaysetImageBytes } from "api-calls/playsets/playsetImages";
import { encodeNoteContent } from "api-calls/notes/noteContent";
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
import { Exporter, ExportFile } from "services/export/types";
import { ExportAbortedError } from "services/export/zipBundle";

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

export interface PlaysetExporterParams {
  playsetId: string;
  userId: string;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new ExportAbortedError();
}

function uniqueFilenames(filenames: string[]): string[] {
  return [...new Set(filenames)];
}

function exportNote(
  note: { content: Uint8Array | null } | undefined
): PlaysetExportNote | null {
  if (!note) {
    return null;
  }
  return {
    contentBase64: note.content ? encodeNoteContent(note.content) : null,
  };
}

interface LoadedPlayset {
  document: PlaysetExportDocument;
  /** (itemId, filename, zip path) for every image file to bundle. */
  images: Array<{ itemId: string; filename: string; path: string }>;
}

export class PlaysetExporter implements Exporter {
  readonly stage = "Playset";

  private readonly playsetId: string;

  private readonly userId: string;

  // The zip bundler calls count() before run(); caching the load (as
  // NotesExporter does) reads the playset once, so the progress total
  // and the files emitted always describe the same playset.
  private cached: { value: LoadedPlayset | undefined } | null = null;

  constructor(params: PlaysetExporterParams) {
    this.playsetId = params.playsetId;
    this.userId = params.userId;
  }

  private async load(
    signal?: AbortSignal
  ): Promise<LoadedPlayset | undefined> {
    if (this.cached !== null) {
      return this.cached.value;
    }
    const value = await this.fetchLoaded(signal);
    this.cached = { value };
    return value;
  }

  private async fetchLoaded(
    signal?: AbortSignal
  ): Promise<LoadedPlayset | undefined> {
    throwIfAborted(signal);
    const playset = await getPlaysetRow({ playsetId: this.playsetId });
    if (!playset) {
      return undefined;
    }
    // Export is the creator's alone (#385): the item reads are
    // creator-only under row-level security anyway, but the playset
    // row itself is readable by every signed-in user, so refuse here
    // rather than bundling a hollow file for anyone else.
    if (playset.creator !== this.userId) {
      throw new Error("Only the playset's creator can export it.");
    }
    throwIfAborted(signal);

    const [locations, npcs, lore, randomTables, plotSteps] = await Promise.all([
      listPlaysetLocations({ playsetId: this.playsetId }),
      listPlaysetNPCs({ playsetId: this.playsetId }),
      listPlaysetLore({ playsetId: this.playsetId }),
      listPlaysetRandomTables({ playsetId: this.playsetId }),
      listPlaysetPlotSteps({ playsetId: this.playsetId }),
    ]);
    throwIfAborted(signal);

    const images: LoadedPlayset["images"] = [];
    const imagePathsFor = (
      kind: PlaysetExportItemKind,
      itemId: string,
      filenames: string[]
    ): string[] =>
      uniqueFilenames(filenames).map((filename) => {
        const path = playsetExportImagePath(kind, itemId, filename);
        images.push({ itemId, filename, path });
        return path;
      });

    // Locations first, so the zip lists them in kind order.
    const exportedLocations: PlaysetExportLocation[] = locations.map(
      (view) => ({
        ...view.location,
        gmDetails: view.gmDetails ?? null,
        publicNote: exportNote(view.publicNote),
        gmOnlyNote: exportNote(view.gmOnlyNote),
        images: imagePathsFor("locations", view.location.id, [
          ...view.location.image_filenames,
          ...(view.location.map_background_image_filename &&
          !view.location.image_filenames.includes(
            view.location.map_background_image_filename
          )
            ? [view.location.map_background_image_filename]
            : []),
        ]),
      })
    );
    const exportedNPCs: PlaysetExportNPC[] = npcs.map((view) => ({
      ...view.npc,
      gmDetails: view.gmDetails ?? null,
      publicNote: exportNote(view.publicNote),
      gmOnlyNote: exportNote(view.gmOnlyNote),
      images: imagePathsFor("npcs", view.npc.id, view.npc.image_filenames),
    }));
    const exportedLore: PlaysetExportLore[] = lore.map((view) => ({
      ...view.lore,
      publicNote: exportNote(view.publicNote),
      gmOnlyNote: exportNote(view.gmOnlyNote),
      images: imagePathsFor("lore", view.lore.id, view.lore.image_filenames),
    }));

    return {
      document: {
        schemaVersion: PLAYSET_EXPORT_SCHEMA_VERSION,
        playset: {
          id: playset.id,
          name: playset.name,
          description: playset.description,
          introduction: playset.introduction,
          content_filter: playset.content_filter,
        },
        locations: exportedLocations,
        npcs: exportedNPCs,
        lore: exportedLore,
        randomTables,
        plotSteps,
      },
      images,
    };
  }

  async count(signal?: AbortSignal): Promise<number> {
    const loaded = await this.load(signal);
    if (!loaded) {
      return 0;
    }
    // playset.json plus every image file.
    return 1 + loaded.images.length;
  }

  async *run(signal?: AbortSignal): AsyncIterable<ExportFile> {
    const loaded = await this.load(signal);
    if (!loaded) {
      return;
    }
    yield {
      path: "playset.json",
      contents: JSON.stringify(loaded.document, null, 2),
    };
    throwIfAborted(signal);
    for (const image of loaded.images) {
      throwIfAborted(signal);
      const bytes = await downloadPlaysetImageBytes(
        this.playsetId,
        image.itemId,
        image.filename
      );
      yield { path: image.path, contents: bytes };
      throwIfAborted(signal);
    }
  }
}
