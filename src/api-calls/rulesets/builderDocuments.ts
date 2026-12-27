import { getSupabaseClient } from "config/supabase.config";
import { extractPdfText } from "api-calls/rulesets/pdfText";

/**
 * Builder documents in the private `builder-documents` bucket, one folder
 * per uploader and target: builder-documents/<uid>/<rulesetId>/<filename>
 * for a ruleset (decision #308), and
 * builder-documents/<uid>/playset-<playsetId>/<filename> for a playset
 * (decision #359, ticket #377). The browser turns each document upload
 * into text and stores the text under the picked file's name -- Markdown
 * and plain text as they are, PDFs through pdfText's embedded-text
 * extraction (a PDF with no text to read is refused there and stores
 * nothing) -- so the server only ever reads text pieces. A playset's
 * image uploads (PNG, JPEG, WebP) store their bytes as picked, for the
 * tickets that send images to the model later.
 *
 * The bucket's access rules let a document read and write exactly when it
 * sits in its uploader's own folder; the builder page only opens for the
 * target's creator, and no other user can reach the files. One file is
 * at most 10 MB: the bucket carries the same cap, and the selection
 * rules below refuse larger picks (and other types) before any file is
 * read.
 */

export const BUILDER_DOCUMENTS_BUCKET = "builder-documents";

export const MAX_BUILDER_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const MAX_BUILDER_DOCUMENT_LABEL = "10 MB";
export const BUILDER_DOCUMENT_TYPE_MESSAGE =
  "Documents must be Markdown (.md), plain text (.txt) or PDF (.pdf) files.";
export const BUILDER_PLAYSET_DOCUMENT_TYPE_MESSAGE =
  "Documents must be Markdown (.md), plain text (.txt), PDF (.pdf) or image (.png, .jpg, .jpeg, .webp) files.";
export const BUILDER_DOCUMENT_TOO_LARGE_MESSAGE =
  `Document is too large. The maximum size is ${MAX_BUILDER_DOCUMENT_LABEL}.`;

export interface BuilderDocument {
  name: string;
  path: string;
  size: number;
}

export function builderDocumentPath(
  uid: string,
  rulesetId: string,
  filename: string
): string {
  return `${uid}/${rulesetId}/${filename}`;
}

/** The folder segment a playset's builder files sit under (decision #359). */
export function playsetBuilderDocumentFolder(playsetId: string): string {
  return `playset-${playsetId}`;
}

export function playsetBuilderDocumentPath(
  uid: string,
  playsetId: string,
  filename: string
): string {
  return `${uid}/${playsetBuilderDocumentFolder(playsetId)}/${filename}`;
}

const BUILDER_IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp"];

/** True when the filename names a PNG, JPEG or WebP image (#377). */
export function isBuilderImageFilename(filename: string): boolean {
  const name = filename.toLowerCase();
  return BUILDER_IMAGE_EXTENSIONS.some((extension) =>
    name.endsWith(extension)
  );
}

function builderImageContentType(filename: string): string {
  const name = filename.toLowerCase();
  if (name.endsWith(".jpg") || name.endsWith(".jpeg")) {
    return "image/jpeg";
  }
  if (name.endsWith(".webp")) {
    return "image/webp";
  }
  return "image/png";
}

/**
 * Refuses files that are not Markdown, plain text or PDF -- or, when
 * `allowImages` is set (the builder for a playset, #377), not a PNG,
 * JPEG or WebP image either -- or that are over the 10 MB cap, with the
 * message the documents area shows; returns null when the file may
 * upload. The extension decides the type: browsers disagree on a .md
 * file's mime type (text/markdown, text/plain, or none), while the name
 * the GM picked is unambiguous.
 */
export function validateBuilderDocumentFile(
  file: File,
  options?: { allowImages?: boolean }
): string | null {
  const name = file.name.toLowerCase();
  const allowImages = options?.allowImages ?? false;
  const isDocument =
    name.endsWith(".md") || name.endsWith(".txt") || name.endsWith(".pdf");
  const isImage = isBuilderImageFilename(name);
  if (!isDocument && !(allowImages && isImage)) {
    return allowImages
      ? BUILDER_PLAYSET_DOCUMENT_TYPE_MESSAGE
      : BUILDER_DOCUMENT_TYPE_MESSAGE;
  }
  if (file.size > MAX_BUILDER_DOCUMENT_BYTES) {
    return BUILDER_DOCUMENT_TOO_LARGE_MESSAGE;
  }
  return null;
}

const BUILDER_DOCUMENTS_LIST_PAGE_SIZE = 100;

/**
 * The target folder's documents as the uploader sees them, sorted by
 * name: the storage listing names each file and carries its size in its
 * metadata. A single list call caps at one page, so the folder is paged
 * through until a page returns fewer than the limit -- a folder holding
 * more than a page would otherwise be only partly seen (#682).
 */
async function listBuilderDocumentsInFolder(
  uid: string,
  folderSegment: string
): Promise<BuilderDocument[]> {
  const folder = `${uid}/${folderSegment}`;
  const documents: BuilderDocument[] = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await getSupabaseClient()
      .storage.from(BUILDER_DOCUMENTS_BUCKET)
      .list(folder, {
        limit: BUILDER_DOCUMENTS_LIST_PAGE_SIZE,
        offset,
      });
    if (error) {
      throw error;
    }
    const page = data ?? [];
    documents.push(
      ...page
        .filter((entry) => entry.metadata != null)
        .map((entry) => ({
          name: entry.name,
          path: `${folder}/${entry.name}`,
          size: entry.metadata?.size ?? 0,
        }))
    );
    if (page.length < BUILDER_DOCUMENTS_LIST_PAGE_SIZE) {
      return documents.sort((a, b) => a.name.localeCompare(b.name));
    }
    offset += page.length;
  }
}

/**
 * The ruleset's documents as the uploader sees them, sorted by name.
 */
export async function listBuilderDocuments(
  uid: string,
  rulesetId: string
): Promise<BuilderDocument[]> {
  return listBuilderDocumentsInFolder(uid, rulesetId);
}

/**
 * The playset's builder documents and images as the uploader sees them,
 * under the playset's folder, sorted by name (#377).
 */
export async function listPlaysetBuilderDocuments(
  uid: string,
  playsetId: string
): Promise<BuilderDocument[]> {
  return listBuilderDocumentsInFolder(
    uid,
    playsetBuilderDocumentFolder(playsetId)
  );
}

/**
 * Stores one document's text under its filename in the given folder,
 * refusing text over the 10 MB cap before anything is sent.
 * Re-uploading a filename replaces its text, as the portrait and
 * chat-image uploads do for their files.
 */
async function uploadBuilderDocumentTextToFolder(
  uid: string,
  folderSegment: string,
  filename: string,
  text: string
): Promise<BuilderDocument> {
  const blob = new Blob([text], { type: "text/plain" });
  if (blob.size > MAX_BUILDER_DOCUMENT_BYTES) {
    throw new Error(BUILDER_DOCUMENT_TOO_LARGE_MESSAGE);
  }
  const path = `${uid}/${folderSegment}/${filename}`;
  const { error } = await getSupabaseClient()
    .storage.from(BUILDER_DOCUMENTS_BUCKET)
    .upload(path, blob, { upsert: true, contentType: "text/plain" });
  if (error) {
    throw error;
  }
  return { name: filename, path, size: blob.size };
}

/**
 * Stores one document's text under its filename, refusing text over the
 * 10 MB cap before anything is sent. Re-uploading a filename replaces its
 * text, as the portrait and chat-image uploads do for their files.
 */
export async function uploadBuilderDocumentText(
  uid: string,
  rulesetId: string,
  filename: string,
  text: string
): Promise<BuilderDocument> {
  return uploadBuilderDocumentTextToFolder(uid, rulesetId, filename, text);
}

/**
 * Stores a picked file's bytes under its filename in the given folder,
 * keeping its image type: the extension's image type, unless the pick
 * already names one of the bucket's image types (#377).
 */
async function uploadBuilderImageToFolder(
  uid: string,
  folderSegment: string,
  file: File
): Promise<BuilderDocument> {
  if (file.size > MAX_BUILDER_DOCUMENT_BYTES) {
    throw new Error(BUILDER_DOCUMENT_TOO_LARGE_MESSAGE);
  }
  const contentType =
    file.type === "image/png" ||
    file.type === "image/jpeg" ||
    file.type === "image/webp"
      ? file.type
      : builderImageContentType(file.name);
  const bytes = await file.arrayBuffer();
  const blob = new Blob([bytes], { type: contentType });
  const path = `${uid}/${folderSegment}/${file.name}`;
  const { error } = await getSupabaseClient()
    .storage.from(BUILDER_DOCUMENTS_BUCKET)
    .upload(path, blob, { upsert: true, contentType });
  if (error) {
    throw error;
  }
  return { name: file.name, path, size: blob.size };
}

/** A document file's text: its words, or a PDF's embedded text. */
async function builderDocumentFileText(file: File): Promise<string> {
  return file.name.toLowerCase().endsWith(".pdf")
    ? await extractPdfText(new Uint8Array(await file.arrayBuffer()))
    : await file.text();
}

/**
 * Uploads a Markdown, plain-text or PDF file as its text -- a PDF's
 * embedded text -- refusing other types and files over 10 MB with their
 * messages before the file is read, and a PDF with no text to read with
 * pdfText's message before anything is stored.
 */
export async function uploadBuilderDocument(
  uid: string,
  rulesetId: string,
  file: File
): Promise<BuilderDocument> {
  const refusal = validateBuilderDocumentFile(file);
  if (refusal) {
    throw new Error(refusal);
  }
  const text = await builderDocumentFileText(file);
  return uploadBuilderDocumentText(uid, rulesetId, file.name, text);
}

/**
 * Uploads a file to the builder for a playset (#377): Markdown,
 * plain-text and PDF files as their text, as the ruleset builder does,
 * and PNG, JPEG and WebP images as their bytes. Other types and files
 * over 10 MB are refused with their messages before the file is read,
 * and a PDF with no text to read with pdfText's message before anything
 * is stored.
 */
export async function uploadPlaysetBuilderDocument(
  uid: string,
  playsetId: string,
  file: File
): Promise<BuilderDocument> {
  const refusal = validateBuilderDocumentFile(file, { allowImages: true });
  if (refusal) {
    throw new Error(refusal);
  }
  const folderSegment = playsetBuilderDocumentFolder(playsetId);
  if (isBuilderImageFilename(file.name)) {
    return uploadBuilderImageToFolder(uid, folderSegment, file);
  }
  const text = await builderDocumentFileText(file);
  return uploadBuilderDocumentTextToFolder(
    uid,
    folderSegment,
    file.name,
    text
  );
}

/**
 * Loads one stored builder image's bytes with the uploader's own token
 * and returns an object URL for its thumbnail, as the playset images
 * do. The object URL holds the bytes until revoked -- the caller owns
 * that.
 */
export async function getBuilderDocumentImageUrl(
  path: string
): Promise<string> {
  const { data, error } = await getSupabaseClient()
    .storage.from(BUILDER_DOCUMENTS_BUCKET)
    .download(path);
  if (error || !data) {
    throw error ?? new Error("Failed to load builder image.");
  }
  return URL.createObjectURL(data);
}

export async function removeBuilderDocument(path: string): Promise<void> {
  const { error } = await getSupabaseClient()
    .storage.from(BUILDER_DOCUMENTS_BUCKET)
    .remove([path]);
  if (error) {
    throw error;
  }
}
