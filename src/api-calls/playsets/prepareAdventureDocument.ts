import { encodeMarkdownNoteContent } from "api-calls/notes/noteContent";
import {
  uploadPictures,
  type PictureUploadFailure,
  type PictureUploadProgress,
  type UploadPicturesOptions,
  type UploadPicturesResult,
} from "api-calls/storage/uploadPictures";
import type { AdventureDocument } from "../../../supabase/functions/shared/adventureDocument.ts";
import { splitBook } from "../../../supabase/functions/shared/bookSplitter.ts";
import type {
  PreparedDocument,
  PreparedPictureDocument,
} from "../../../supabase/functions/shared/preparedDocument.ts";
import { PICTURE_LIBRARY_BUCKET } from "./playsetImages";

/**
 * The browser's prepare step (#825): between the package checks and
 * staging, a checked adventure document becomes the prepared
 * document the staging writer takes. Every picture file the
 * document names is uploaded into the adventure's own folder
 * through the one picture upload module (#815, four at a time,
 * progress reported) and turned into its stored file facts; every
 * book file is split into its sections with the book splitter
 * (#797); the Markdown descriptions and GM notes of places and
 * NPCs and the text and GM notes of lore entries become note
 * content with the existing converter, because the apply writes
 * them without a live editor; and the adventure's suggested
 * ruleset is resolved against the catalogue the user can pick
 * from (by id first, then by name), or dropped with a warning
 * when the server has no such ruleset. Spec 3's Break it down
 * reuses this step unchanged for its drafts.
 *
 * The upload and the catalogue are parameters so a unit test can
 * fake them. `files` maps each package path to the file's blob;
 * the checks step has already refused a package whose named files
 * are missing or head-only, so a missing book file here is a
 * caller error and refuses, while a picture whose upload fails
 * (or whose file is missing) comes back in `failedPictures` by
 * path — and stays out of the prepared document — so the caller
 * can retry just those.
 */

/** One ruleset the user can pick from, as the catalogue lists it. */
export interface PickableRulesetEntry {
  id: string;
  name: string;
}

/** The picture upload the prepare step sends files through. */
export type PreparePictureUpload = (
  options: UploadPicturesOptions
) => Promise<UploadPicturesResult>;

/** What `prepareDocument` reads. */
export interface PrepareDocumentOptions {
  playsetId: string;
  document: AdventureDocument;
  files:
    | ReadonlyMap<string, Blob>
    | Readonly<Record<string, Blob>>;
  catalogue: readonly PickableRulesetEntry[];
  upload?: PreparePictureUpload;
  onProgress?: (progress: PictureUploadProgress) => void;
}

/** What `prepareDocument` returns. */
export interface PrepareDocumentResult {
  prepared: PreparedDocument;
  warnings: string[];
  failedPictures: PictureUploadFailure[];
}

function fileAt(
  files: PrepareDocumentOptions["files"],
  path: string
): Blob | undefined {
  return files instanceof Map
    ? files.get(path)
    : (files as Readonly<Record<string, Blob>>)[path];
}

/** The blob as a `File` named for its package path, when it is not one already. */
function asFile(blob: Blob, path: string): File {
  if (blob instanceof File) {
    return blob;
  }
  const name = path.split("/").pop() ?? path;
  return new File([blob], name, blob.type ? { type: blob.type } : undefined);
}

/**
 * The folder a picture record's storage name must sit in
 * (`playsets/<adventure id>/<digest>.<ext>`, #813) — the folder its
 * files are uploaded into.
 */
function adventurePictureFolder(playsetId: string): string {
  return `playsets/${playsetId}`;
}

/**
 * Resolves the document's suggested ruleset against the catalogue:
 * the entry with its id when there is one, else the entry with its
 * name. No suggestion and no match both leave it unresolved; the
 * caller loses the suggestion and, for a named one the server does
 * not have, warns that it is not on this server.
 */
function resolveSuggestedRuleset(
  document: AdventureDocument,
  catalogue: readonly PickableRulesetEntry[]
): { resolved?: { id: string; name: string }; warning?: string } {
  const suggested = document.adventure.suggestedRuleset;
  if (suggested === undefined) {
    return {};
  }
  const byId =
    suggested.id !== undefined
      ? catalogue.find((entry) => entry.id === suggested.id)
      : undefined;
  const byName =
    byId === undefined && suggested.name !== undefined
      ? catalogue.find((entry) => entry.name === suggested.name)
      : undefined;
  const entry = byId ?? byName;
  if (entry !== undefined) {
    return { resolved: { id: entry.id, name: entry.name } };
  }
  const label = suggested.name ?? suggested.id ?? "";
  return {
    warning:
      label !== ""
        ? `This package suggests the ruleset '${label}', which isn't on this server.`
        : `This package suggests a ruleset that isn't on this server.`,
  };
}

/**
 * Prepares a checked adventure document for the one apply: uploads
 * its pictures, splits its books, converts its notes to note
 * content and resolves its suggested ruleset. The document is not
 * mutated.
 */
export async function prepareDocument(
  options: PrepareDocumentOptions
): Promise<PrepareDocumentResult> {
  const { playsetId, document, files, catalogue, onProgress } = options;
  const upload: PreparePictureUpload =
    options.upload ?? ((uploadOptions) => uploadPictures(uploadOptions));
  const folder = adventurePictureFolder(playsetId);
  const warnings: string[] = [];

  // Books first: splitting refuses a missing book file before any
  // picture is uploaded, and reports splitter problems as warnings
  // instead of dropping them silently (a checked package has none;
  // a draft reused through this step may).
  const books: PreparedDocument["books"] = [];
  for (const book of document.books) {
    const blob = fileAt(files, book.file);
    if (blob === undefined) {
      throw new Error(
        `${book.file}: the file ${book.file} is not in the package.`
      );
    }
    const text = await blob.text();
    const { sections, problems } = splitBook(text, { title: book.title });
    for (const problem of problems) {
      warnings.push(`${book.file}: ${problem.message}`);
    }
    books.push({ key: book.key, title: book.title, sections });
  }

  // Pictures: every distinct named file that is here, uploaded in
  // document order. Failures are gathered by path and reported in
  // document order, so the caller can retry them by path.
  const failureByPath = new Map<string, string>();
  const uploadEntries: { file: File; path: string }[] = [];
  const seenPaths = new Set<string>();
  for (const picture of document.pictures) {
    if (seenPaths.has(picture.file)) {
      continue;
    }
    seenPaths.add(picture.file);
    const blob = fileAt(files, picture.file);
    if (blob === undefined) {
      failureByPath.set(
        picture.file,
        `${picture.file}: the file ${picture.file} is not in the package.`
      );
      continue;
    }
    uploadEntries.push({ file: asFile(blob, picture.file), path: picture.file });
  }
  const uploadResult = await upload({
    bucket: PICTURE_LIBRARY_BUCKET,
    folder,
    files: uploadEntries,
    onProgress,
  });
  for (const failure of uploadResult.failed) {
    failureByPath.set(failure.path, failure.reason);
  }
  const factsByPath = new Map(
    uploadResult.uploaded.map((facts) => [facts.path, facts])
  );
  const pictures: PreparedPictureDocument[] = [];
  for (const picture of document.pictures) {
    const facts = factsByPath.get(picture.file);
    if (facts === undefined) {
      continue;
    }
    pictures.push({
      key: picture.key,
      caption: picture.caption,
      tags: picture.tags,
      kind: picture.kind,
      hidden: picture.hidden,
      storageName: `${folder}/${facts.storageName}`,
      previewName: `${folder}/${facts.previewName}`,
      digest: facts.digest,
      originalFileName: facts.originalName,
      packagePath: picture.file,
      mimeType: facts.type,
      sizeBytes: facts.size,
      width: facts.width,
      height: facts.height,
    });
  }
  const failedPictures: PictureUploadFailure[] = [];
  for (const path of seenPaths) {
    const reason = failureByPath.get(path);
    if (reason !== undefined) {
      failedPictures.push({ path, reason });
    }
  }

  // Notes: Markdown becomes note content, because the apply
  // writes these without a live editor.
  const places = document.places.map((place) => {
    const { description, gmNotes, ...rest } = place;
    return {
      ...rest,
      publicNoteContent: encodeMarkdownNoteContent(description),
      gmNoteContent: encodeMarkdownNoteContent(gmNotes),
    };
  });
  const npcs = document.npcs.map((npc) => {
    const { description, gmNotes, ...rest } = npc;
    return {
      ...rest,
      publicNoteContent: encodeMarkdownNoteContent(description),
      gmNoteContent: encodeMarkdownNoteContent(gmNotes),
    };
  });
  const lore = document.lore.map((entry) => {
    const { text, gmNotes, ...rest } = entry;
    return {
      ...rest,
      publicNoteContent: encodeMarkdownNoteContent(text),
      gmNoteContent: encodeMarkdownNoteContent(gmNotes),
    };
  });

  // The suggested ruleset, resolved against the catalogue or
  // dropped with a warning when this server has no such ruleset.
  const adventure = { ...document.adventure };
  const { resolved, warning } = resolveSuggestedRuleset(document, catalogue);
  if (resolved !== undefined) {
    adventure.suggestedRuleset = resolved;
  } else {
    delete adventure.suggestedRuleset;
  }
  if (warning !== undefined) {
    warnings.push(warning);
  }

  return {
    prepared: {
      formatVersion: document.formatVersion,
      ...(document.generator !== undefined
        ? { generator: document.generator }
        : {}),
      adventure,
      books,
      pictures,
      places,
      npcs,
      lore,
      tables: document.tables,
      handouts: document.handouts,
      threats: document.threats,
      chapters: document.chapters,
    },
    warnings,
    failedPictures,
  };
}
