import { getSupabaseClient } from "config/supabase.config";
import { extractPdfText } from "api-calls/rulesets/pdfText";

/**
 * Builder documents in the private `builder-documents` bucket, one folder
 * per uploader and ruleset: builder-documents/<uid>/<rulesetId>/<filename>
 * (decision #308). The browser turns each upload into text and stores the
 * text under the picked file's name -- Markdown and plain text as they
 * are, PDFs through pdfText's embedded-text extraction (a PDF with no
 * text to read is refused there and stores nothing) -- so the server only
 * ever reads text pieces.
 *
 * The bucket's access rules let a document read and write exactly when it
 * sits in its uploader's own folder; the builder page only opens for the
 * ruleset's creator, and no other user can reach the files. One document
 * is at most 10 MB: the bucket carries the same cap for the stored text,
 * and the selection rules below refuse larger picks (and other types)
 * before any file is read.
 */

export const BUILDER_DOCUMENTS_BUCKET = "builder-documents";

export const MAX_BUILDER_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const MAX_BUILDER_DOCUMENT_LABEL = "10 MB";
export const BUILDER_DOCUMENT_TYPE_MESSAGE =
  "Documents must be Markdown (.md), plain text (.txt) or PDF (.pdf) files.";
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

/**
 * Refuses files that are not Markdown, plain text or PDF, or that are over
 * the 10 MB cap, with the message the documents area shows; returns null
 * when the file may upload. The extension decides the type: browsers
 * disagree on a .md file's mime type (text/markdown, text/plain, or
 * none), while the name the GM picked is unambiguous.
 */
export function validateBuilderDocumentFile(file: File): string | null {
  const name = file.name.toLowerCase();
  if (
    !name.endsWith(".md") &&
    !name.endsWith(".txt") &&
    !name.endsWith(".pdf")
  ) {
    return BUILDER_DOCUMENT_TYPE_MESSAGE;
  }
  if (file.size > MAX_BUILDER_DOCUMENT_BYTES) {
    return BUILDER_DOCUMENT_TOO_LARGE_MESSAGE;
  }
  return null;
}

function builderDocumentFolder(uid: string, rulesetId: string): string {
  return `${uid}/${rulesetId}`;
}

/**
 * The ruleset's documents as the uploader sees them, sorted by name: the
 * storage listing names each file and carries its size in its metadata.
 */
export async function listBuilderDocuments(
  uid: string,
  rulesetId: string
): Promise<BuilderDocument[]> {
  const folder = builderDocumentFolder(uid, rulesetId);
  const { data, error } = await getSupabaseClient()
    .storage.from(BUILDER_DOCUMENTS_BUCKET)
    .list(folder, { limit: 100, offset: 0 });
  if (error) {
    throw error;
  }
  return (data ?? [])
    .filter((entry) => entry.metadata != null)
    .map((entry) => ({
      name: entry.name,
      path: builderDocumentPath(uid, rulesetId, entry.name),
      size: entry.metadata?.size ?? 0,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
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
  const blob = new Blob([text], { type: "text/plain" });
  if (blob.size > MAX_BUILDER_DOCUMENT_BYTES) {
    throw new Error(BUILDER_DOCUMENT_TOO_LARGE_MESSAGE);
  }
  const path = builderDocumentPath(uid, rulesetId, filename);
  const { error } = await getSupabaseClient()
    .storage.from(BUILDER_DOCUMENTS_BUCKET)
    .upload(path, blob, { upsert: true, contentType: "text/plain" });
  if (error) {
    throw error;
  }
  return { name: filename, path, size: blob.size };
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
  const text = file.name.toLowerCase().endsWith(".pdf")
    ? await extractPdfText(new Uint8Array(await file.arrayBuffer()))
    : await file.text();
  return uploadBuilderDocumentText(uid, rulesetId, file.name, text);
}

export async function removeBuilderDocument(path: string): Promise<void> {
  const { error } = await getSupabaseClient()
    .storage.from(BUILDER_DOCUMENTS_BUCKET)
    .remove([path]);
  if (error) {
    throw error;
  }
}
