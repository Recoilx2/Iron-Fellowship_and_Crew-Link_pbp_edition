import {
  list as listRulesets,
  type RulesetCatalogueEntry,
} from "data/rulesetCatalogue";
import { logError, shownReference } from "functions/errorReference";
import type { AdventureDocument } from "../../../supabase/functions/shared/adventureDocument.ts";
import {
  checkPackage,
  type PackageFileEntry,
} from "../../../supabase/functions/shared/packageChecks.ts";
import { readPackageManifest } from "../../../supabase/functions/shared/packageReader.ts";
import type { PreparedDocument } from "../../../supabase/functions/shared/preparedDocument.ts";
import {
  applyStagedDocument,
  type ApplyAdventureDocumentResult,
} from "./applyAdventureDocument";
import { createPlayset } from "./createPlayset";
import { deletePlayset } from "./deletePlayset";
import {
  PICTURE_LIBRARY_BUCKET,
  deleteStorageFolder,
} from "./playsetImages";
import {
  prepareDocument,
  type PickableRulesetEntry,
  type PrepareDocumentOptions,
  type PrepareDocumentResult,
} from "./prepareAdventureDocument";
import {
  discardStaging,
  stageDocument,
} from "./stageAdventureDocument";

/**
 * Importing an adventure package (#871, user stories 15 and 16):
 * the browser's half of the pipeline that runs a package through the
 * reader (#807, which upgrades an old `playset.json`), the package
 * checks (#809), the prepare step (#825), the staging (#823) and the
 * one transactional apply (#824).
 *
 * Reading is separate from importing so nothing is created until the
 * person has seen the result: `readPackage` turns the package's files
 * into the adventure document, every problem at once, or the
 * summary; `importPackage` then creates the adventure, uploads its
 * pictures four at a time with progress, splits its books, stages the
 * prepared document and applies it in one call. A failure after the
 * adventure exists leaves nothing behind: the staging is discarded,
 * the adventure's library files are deleted and the adventure itself
 * is deleted, and the person sees the generic message with its
 * "ref:" code, never a refusal's own words.
 *
 * The files are a map from each path inside the package to its blob,
 * so the zip reader (`packageZip.ts`) and the folder import (#872)
 * hand over exactly the same thing.
 */

/** A package's files: each path inside the package, and its blob. */
export type PackageFiles = ReadonlyMap<string, Blob>;

/** The manifest names a package may carry, newest first. */
const MANIFEST_NAMES = ["adventure.json", "playset.json"] as const;

/** How much of a non-book file the checks need to sniff its type. */
const SNIFF_BYTES = 1024;

/** One kind's count in the summary the person reads before importing. */
export interface PackageCount {
  /** The document's field name for the kind. */
  kind: string;
  /** The kind in words, for one item. */
  singular: string;
  /** The kind in words, for several items. */
  plural: string;
  count: number;
}

/** What the summary shows: the adventure's name and every kind it holds. */
export interface PackageSummary {
  name: string;
  counts: PackageCount[];
}

/** What reading a package comes to: its problems, or its document and summary. */
export type ReadPackageResult =
  | { problems: string[] }
  | {
      document: AdventureDocument;
      summary: PackageSummary;
      warnings: string[];
    };

/** The kinds the summary counts, in the order the document lists them. */
const SUMMARY_KINDS: readonly {
  kind: string;
  singular: string;
  plural: string;
  count: (document: AdventureDocument) => number;
}[] = [
  {
    kind: "books",
    singular: "source book",
    plural: "source books",
    count: (document) => document.books.length,
  },
  {
    kind: "pictures",
    singular: "picture",
    plural: "pictures",
    count: (document) => document.pictures.length,
  },
  {
    kind: "places",
    singular: "place",
    plural: "places",
    count: (document) => document.places.length,
  },
  {
    kind: "npcs",
    singular: "NPC",
    plural: "NPCs",
    count: (document) => document.npcs.length,
  },
  {
    kind: "lore",
    singular: "lore entry",
    plural: "lore entries",
    count: (document) => document.lore.length,
  },
  {
    kind: "tables",
    singular: "random table",
    plural: "random tables",
    count: (document) => document.tables.length,
  },
  {
    kind: "handouts",
    singular: "handout",
    plural: "handouts",
    count: (document) => document.handouts.length,
  },
  {
    kind: "threats",
    singular: "threat",
    plural: "threats",
    count: (document) => document.threats.length,
  },
  {
    kind: "chapters",
    singular: "chapter",
    plural: "chapters",
    count: (document) => document.chapters.length,
  },
  {
    kind: "scenes",
    singular: "scene",
    plural: "scenes",
    count: (document) =>
      document.chapters.reduce(
        (total, chapter) => total + chapter.scenes.length,
        0
      ),
  },
];

/** The summary of a checked document: its name and every kind it holds. */
export function summarisePackage(
  document: AdventureDocument
): PackageSummary {
  return {
    name: document.adventure.name,
    counts: SUMMARY_KINDS.map((entry) => ({
      kind: entry.kind,
      singular: entry.singular,
      plural: entry.plural,
      count: entry.count(document),
    })).filter((entry) => entry.count > 0),
  };
}

/** One summary line in words: "1 chapter", "3 pictures". */
export function packageCountText(entry: PackageCount): string {
  return `${entry.count} ${entry.count === 1 ? entry.singular : entry.plural}`;
}

/**
 * What the checks are handed for one file: books whole, because their
 * headings and passages are read; everything else by its first bytes
 * and size, which is all a picture's type and weight need, so a large
 * picture is not unpacked again here.
 */
async function fileEntryFor(
  blob: Blob,
  wholeIsNeeded: boolean
): Promise<PackageFileEntry> {
  if (wholeIsNeeded) {
    return await blob.text();
  }
  const head = await blob.slice(0, SNIFF_BYTES).arrayBuffer();
  return { firstBytes: new Uint8Array(head), size: blob.size };
}

/**
 * Reads a package: its manifest through the reader (a version 1
 * manifest, or an old `playset.json` upgraded), then the package
 * checks over its files. Every problem comes back together, naming
 * the file, the item and the field; nothing is created and no staging
 * is written here. Otherwise the checked document, its summary and
 * the checks' warnings come back.
 */
export async function readPackage(options: {
  files: PackageFiles;
}): Promise<ReadPackageResult> {
  const { files } = options;
  const manifestPath = MANIFEST_NAMES.find((name) => files.has(name));
  const manifest =
    manifestPath === undefined ? undefined : files.get(manifestPath);
  if (manifestPath === undefined || manifest === undefined) {
    return {
      problems: [
        "This package has no adventure.json at its root or in its one top-level folder.",
      ],
    };
  }
  const read = readPackageManifest({
    manifestPath,
    manifestText: await manifest.text(),
    filePaths: [...files.keys()],
  });
  if ("problems" in read) {
    return { problems: read.problems };
  }
  const { document } = read;

  // The checks look up every file the document names, so the book
  // files are handed over whole and the rest by their first bytes.
  const bookFiles = new Set(document.books.map((book) => book.file));
  const entries = new Map<string, PackageFileEntry>();
  for (const [path, blob] of files) {
    entries.set(path, await fileEntryFor(blob, bookFiles.has(path)));
  }
  const checked = checkPackage(document, entries);
  if (checked.problems.length > 0) {
    return { problems: checked.problems };
  }
  return {
    document,
    summary: summarisePackage(document),
    warnings: checked.warnings,
  };
}

/** One step of an import, for the progress line. */
export type ImportProgress =
  | { phase: "pictures"; done: number; total: number }
  | { phase: "staging" }
  | { phase: "applying" };

/** The progress line's words for one step. */
export function importProgressText(progress: ImportProgress): string {
  switch (progress.phase) {
    case "pictures":
      return `Uploading pictures: ${progress.done} of ${progress.total}…`;
    case "staging":
      return "Staging the adventure…";
    case "applying":
      return "Applying the adventure…";
  }
}

/**
 * Everything an import calls outside this module. Each one defaults
 * to the real call; a unit test fakes them, so the pipeline's order
 * and its cleanup after a failure are proved without a stack.
 */
export interface ImportPackageDeps {
  createAdventure: (name: string) => Promise<{ id: string }>;
  catalogue: () => Promise<readonly PickableRulesetEntry[]>;
  prepare: (
    options: PrepareDocumentOptions
  ) => Promise<PrepareDocumentResult>;
  stage: (playsetId: string, prepared: PreparedDocument) => Promise<string>;
  discard: (stagingId: string) => Promise<void>;
  apply: (params: {
    playsetId: string;
    stagingId: string;
  }) => Promise<ApplyAdventureDocumentResult>;
  deleteLibraryFiles: (playsetId: string) => Promise<void>;
  deleteAdventure: (playsetId: string) => Promise<void>;
}

/** The rulesets a package's suggested ruleset may resolve against. */
async function pickableRulesets(): Promise<readonly PickableRulesetEntry[]> {
  const entries: RulesetCatalogueEntry[] = await listRulesets();
  return entries
    .filter((entry) => entry.hasRow)
    .map((entry) => ({ id: entry.id, name: entry.name }));
}

const DEFAULT_DEPS: ImportPackageDeps = {
  createAdventure: (name) => createPlayset({ name }),
  catalogue: pickableRulesets,
  prepare: (options) => prepareDocument(options),
  stage: (playsetId, prepared) => stageDocument(playsetId, prepared),
  discard: (stagingId) => discardStaging(stagingId),
  apply: (params) => applyStagedDocument(params),
  deleteLibraryFiles: (playsetId) =>
    deleteStorageFolder(PICTURE_LIBRARY_BUCKET, `playsets/${playsetId}`),
  deleteAdventure: async (playsetId) => {
    await deletePlayset({ playsetId });
  },
};

/** What an import produces: the new adventure and the apply's counts. */
export interface ImportPackageResult {
  playsetId: string;
  counts: Record<string, number>;
  ids: Record<string, Record<string, string>>;
}

/** What the person sees for a failed import: generic, with its "ref:". */
export function importFailureText(error: unknown): string {
  return `Failed to import the adventure. (ref: ${shownReference(error)})`;
}

async function cleanUpAfterFailure(
  deps: ImportPackageDeps,
  playsetId: string,
  stagingId: string | undefined
): Promise<void> {
  // The ticket's order: the staging first, then the adventure's
  // library files, then the adventure. Each step is attempted even
  // when an earlier one fails, so nothing is skipped silently.
  if (stagingId !== undefined) {
    try {
      await deps.discard(stagingId);
    } catch (e) {
      logError("importPackage discard staging", e);
    }
  }
  try {
    await deps.deleteLibraryFiles(playsetId);
  } catch (e) {
    logError("importPackage delete library files", e);
  }
  try {
    await deps.deleteAdventure(playsetId);
  } catch (e) {
    logError("importPackage delete adventure", e);
  }
}

/**
 * Imports a package as a new adventure (#871): creates it private to
 * its importer, prepares the document (pictures uploaded four at a
 * time, books split, notes converted), stages it in parts under the
 * request cap, applies it in one call and returns the new adventure
 * with the apply's counts. The package is read again here, so the
 * document applied is exactly the one the checks passed; a package
 * with problems refuses before anything is created.
 *
 * A failure after the adventure exists discards the staging, deletes
 * the adventure's library files and deletes the adventure, then
 * rethrows for `importFailureText`.
 */
export async function importPackage(
  options: {
    files: PackageFiles;
    onProgress?: (progress: ImportProgress) => void;
    deps?: ImportPackageDeps;
  }
): Promise<ImportPackageResult> {
  const { files, onProgress } = options;
  const deps: ImportPackageDeps = { ...DEFAULT_DEPS, ...options.deps };

  const read = await readPackage({ files });
  if ("problems" in read) {
    // The dialog shows the problems before Import is offered, so a
    // package that reaches here with problems is a caller error.
    throw new Error(read.problems.join(" "));
  }
  const { document } = read;

  let playsetId: string | undefined;
  let stagingId: string | undefined;
  try {
    const created = await deps.createAdventure(document.adventure.name);
    playsetId = created.id;
    const catalogue = await deps.catalogue();
    const { prepared, failedPictures } = await deps.prepare({
      playsetId,
      document,
      files,
      catalogue,
      onProgress: (progress) =>
        onProgress?.({
          phase: "pictures",
          done: progress.done,
          total: progress.total,
        }),
    });
    if (failedPictures.length > 0) {
      // A package is all or nothing: a picture that did not arrive
      // would leave an adventure missing its art. The reasons are
      // logged as one line, because the person sees the generic
      // message.
      const reasons = failedPictures
        .map((failure) => failure.reason)
        .join(" / ");
      logError("importPackage pictures", reasons);
      throw new Error(
        `the package's pictures could not all be uploaded (${failedPictures.length}): ${reasons}`
      );
    }
    onProgress?.({ phase: "staging" });
    stagingId = await deps.stage(playsetId, prepared);
    onProgress?.({ phase: "applying" });
    const applied = await deps.apply({ playsetId, stagingId });
    return {
      playsetId,
      counts: applied.counts,
      ids: applied.ids,
    };
  } catch (e) {
    if (playsetId !== undefined) {
      await cleanUpAfterFailure(deps, playsetId, stagingId);
    }
    logError("importPackage", e);
    throw e;
  }
}
