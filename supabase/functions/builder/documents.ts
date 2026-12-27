/**
 * The builder's document tool (spec #248, ticket #326; decisions
 * #308, #309, #328): a ticked document is read in 12,000-character
 * pieces, cut at a paragraph break where one falls in a piece's last
 * tenth, and the model asks for pieces one at a time through the
 * `read_document` tool while the server runs the loop.
 *
 * Bounds: a piece is served only for an id the creator ticked for
 * this chat request (`documentIds`, never saved on the conversation)
 * that sits in the caller's own folder for this target — the same
 * `<user id>/<ruleset id>/<filename>` shape a ruleset upload uses, or
 * `<user id>/playset-<playset id>/<filename>` for a playset target
 * (#378, decision #359). The storage read carries the caller's JWT, so
 * the bucket's own-folder rules stay the gate even if both checks
 * above were bypassed. Anything else — another user's document, an
 * unticked one, a missing file — answers the tool call as not found
 * and fetches nothing.
 *
 * Nothing here throws: the model's arguments are never trusted, so a
 * malformed call, an unparsable piece index and a vanished document
 * each come back as a tool result the model can read and recover
 * from, exactly as a missing piece does.
 */
import type { BuilderEnv, UpstreamFetch } from "./env.ts";
import type { UpstreamToolDefinition } from "../_shared/ai/upstream.ts";
import {
  DOCUMENT_PIECE_CHARS,
  READ_DOCUMENT_TOOL_NAME,
} from "./protocol.ts";

/** The builder-documents bucket the uploads store text in (#308). */
export const BUILDER_DOCUMENTS_BUCKET = "builder-documents";

/**
 * Cuts a document's text into pieces of at most `pieceChars`
 * characters, ending a piece at a paragraph break where one falls in
 * its last tenth (so a piece rarely splits a paragraph it could have
 * kept whole). The pieces reassemble into the text exactly; an empty
 * document has no pieces.
 */
export function splitDocumentIntoPieces(
  text: string,
  pieceChars: number = DOCUMENT_PIECE_CHARS,
): string[] {
  const limit =
    Number.isFinite(pieceChars) && pieceChars > 0
      ? Math.trunc(pieceChars)
      : DOCUMENT_PIECE_CHARS;
  const lastTenthStart = limit - Math.floor(limit / 10);
  const pieces: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    const cut = paragraphCutInLastTenth(window, lastTenthStart, limit);
    pieces.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest.length > 0) {
    pieces.push(rest);
  }
  return pieces;
}

/**
 * Where to cut a full window: just after the last paragraph break
 * (`\n\n`, or `\r\n\r\n`) when it starts in the window's last tenth,
 * else at the limit. A break starting at the window's very end would
 * cut past the limit, so that piece ends at the break itself.
 */
function paragraphCutInLastTenth(
  window: string,
  lastTenthStart: number,
  limit: number,
): number {
  let best: { start: number; after: number } | null = null;
  for (const separator of ["\n\n", "\r\n\r\n"]) {
    const start = window.lastIndexOf(separator);
    if (start >= lastTenthStart) {
      const after = start + separator.length;
      if (!best || after > best.after) best = { start, after };
    }
  }
  if (!best) return limit;
  return best.after <= limit ? best.after : best.start;
}

/** The MIME type each builder image extension names (#377, #382). */
const IMAGE_MIME_TYPES: ReadonlyArray<readonly [string, string]> = [
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
];

/**
 * The MIME type an image document's extension names, or null for none.
 * An image is not a text document piece, and `read_document` never
 * serves one as text — ticked images travel to the model as image
 * input instead (#382).
 */
export function imageMimeTypeForDocumentId(documentId: string): string | null {
  const lower = documentId.toLowerCase();
  for (const [extension, mimeType] of IMAGE_MIME_TYPES) {
    if (lower.endsWith(extension)) return mimeType;
  }
  return null;
}

/** True when a document id names an image file (PNG, JPEG or WebP). */
export function isImageDocumentId(documentId: string): boolean {
  return imageMimeTypeForDocumentId(documentId) !== null;
}

/** The magic bytes each supported image type starts with (#682). */
const PNG_MAGIC_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_MAGIC_BYTES = [0xff, 0xd8, 0xff] as const;
const RIFF_MAGIC_BYTES = [0x52, 0x49, 0x46, 0x46] as const; // "RIFF"
const WEBP_MAGIC_BYTES = [0x57, 0x45, 0x42, 0x50] as const; // "WEBP"

/** True when `bytes` carry `magic` at `offset`. */
function hasMagicBytes(
  bytes: Uint8Array,
  magic: readonly number[],
  offset: number = 0,
): boolean {
  if (bytes.length < offset + magic.length) return false;
  return magic.every((byte, index) => bytes[offset + index] === byte);
}

/**
 * The MIME type an image's bytes sniff as (#682), read from their
 * magic bytes rather than their filename: PNG, JPEG or WebP, the
 * types the builder takes. Null when the bytes match none — a file
 * named `.png` holding something else is refused, never mislabelled
 * as an image it is not.
 */
export function sniffImageMimeType(bytes: Uint8Array): string | null {
  if (hasMagicBytes(bytes, PNG_MAGIC_BYTES)) return "image/png";
  if (hasMagicBytes(bytes, JPEG_MAGIC_BYTES)) return "image/jpeg";
  if (
    hasMagicBytes(bytes, RIFF_MAGIC_BYTES) &&
    hasMagicBytes(bytes, WEBP_MAGIC_BYTES, 8)
  ) {
    return "image/webp";
  }
  return null;
}

/**
 * The size bounds one turn's ticked images must stay inside (#382):
 * no single image past the 10 MB the bucket itself allows uploads,
 * and no more than 25 MB of image bytes in a turn — the server never
 * trusts the bucket cap alone, and an unbounded tick of 10 MB files
 * would build a base64 payload far past what one function call (or
 * one model request) can carry.
 */
export const MAX_TICKED_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_TICKED_IMAGES_TOTAL_BYTES = 25 * 1024 * 1024;

/**
 * Base64 for stored bytes, built in chunks so a multi-megabyte image
 * never goes through one giant string spread: the Edge Runtime and
 * Node both offer `btoa` over Latin-1 strings, so each chunk converts
 * byte by byte.
 */
function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

/** The folder segment a playset's builder documents sit under (#359). */
export function playsetDocumentFolder(playsetId: string): string {
  return `playset-${playsetId}`;
}

/**
 * The file names of the images uploaded to one playset's builder
 * folder (#383), or null when the listing cannot be read as the
 * caller. The read rides the caller's JWT to the storage list API,
 * so the bucket's own-folder rules stay the gate; only entries
 * naming image files are listed, never other documents.
 */
export async function listUploadedPlaysetImageNames(
  env: BuilderEnv,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  userId: string,
  playsetId: string,
  signal?: AbortSignal,
): Promise<string[] | null> {
  const pageSize = 100;
  const names: string[] = [];
  // Page by page, as the browser listing does: a folder holding
  // more than a page would otherwise be only partly seen.
  for (let offset = 0; ; offset += pageSize) {
    let response: Response;
    try {
      const headers = new Headers();
      headers.set("apikey", env.anonKey);
      headers.set("Authorization", `Bearer ${callerToken}`);
      headers.set("Content-Type", "application/json");
      response = await fetchImpl(
        `${env.supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/list/${BUILDER_DOCUMENTS_BUCKET}`,
        {
          method: "POST",
          headers,
          body: JSON.stringify({
            prefix: `${userId}/${playsetDocumentFolder(playsetId)}`,
            limit: pageSize,
            offset,
            sortBy: { column: "name", order: "asc" },
          }),
          signal,
        },
      );
    } catch {
      return null;
    }
    if (!response.ok) return null;
    let entries: unknown;
    try {
      entries = await response.json();
    } catch {
      return null;
    }
    if (!Array.isArray(entries)) return null;
    for (const entry of entries) {
      if (
        entry !== null &&
        typeof entry === "object" &&
        typeof (entry as { name?: unknown }).name === "string" &&
        (entry as { id?: unknown }).id != null &&
        isImageDocumentId((entry as { name: string }).name)
      ) {
        names.push((entry as { name: string }).name);
      }
    }
    if (entries.length < pageSize) return names;
  }
}

/**
 * True exactly for a document id in the shape the upload stores —
 * `<user id>/<folder>/<filename>`, the caller's own folder for this
 * target (a ruleset id, or `playset-<playset id>` for a playset) — so
 * no segment tricks its way elsewhere.
 */
export function isOwnBuilderDocumentId(
  documentId: unknown,
  userId: string,
  folderSegment: string,
): documentId is string {
  if (typeof documentId !== "string") return false;
  const segments = documentId.split("/");
  return (
    segments.length === 3 &&
    segments[0] === userId &&
    segments[1] === folderSegment &&
    segments[2].length > 0 &&
    !segments.includes("..") &&
    !segments.includes(".")
  );
}

/**
 * One stored builder document's response, or null when it cannot be
 * read as the caller. The read rides the caller's JWT to the storage
 * API, so the bucket rules answer for anything this module missed.
 */
async function fetchStoredDocument(
  env: BuilderEnv,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  documentId: string,
  signal?: AbortSignal,
): Promise<Response | null> {
  const path = documentId.split("/").map(encodeURIComponent).join("/");
  let response: Response;
  try {
    const headers = new Headers();
    headers.set("apikey", env.anonKey);
    headers.set("Authorization", `Bearer ${callerToken}`);
    response = await fetchImpl(
      `${env.supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/${BUILDER_DOCUMENTS_BUCKET}/${path}`,
      { headers, signal },
    );
  } catch {
    return null;
  }
  return response.ok ? response : null;
}

/**
 * The pieces of one stored document, or null when it cannot be read.
 */
async function loadDocumentPieces(
  env: BuilderEnv,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  documentId: string,
  signal?: AbortSignal,
): Promise<string[] | null> {
  const response = await fetchStoredDocument(
    env,
    callerToken,
    fetchImpl,
    documentId,
    signal,
  );
  if (!response) return null;
  let text: string;
  try {
    text = await response.text();
  } catch {
    return null;
  }
  return splitDocumentIntoPieces(text);
}

/** What loading ticked images for one chat turn reads against (#382). */
export interface TickedImageContext {
  env: BuilderEnv;
  callerToken: string;
  fetchImpl: UpstreamFetch;
  userId: string;
  /** The target's folder segment, as for document reads. */
  documentFolder: string;
  signal?: AbortSignal;
}

/**
 * The result of loading one turn's ticked images (#682): the data
 * URLs on success, or the reason the turn is refused together with a
 * message that names the problem for the creator. These failures are
 * the creator's own images to fix, so the caller answers them as a
 * 4xx, never as an upstream (502) failure.
 */
export type TickedImageLoadResult =
  | { ok: true; urls: string[] }
  | {
      ok: false;
      reason: "not-own" | "unreadable" | "too-large";
      message: string;
    };

/** The size bounds named in refusal messages, in whole MB (#682). */
const PER_IMAGE_LIMIT_MB = MAX_TICKED_IMAGE_BYTES / (1024 * 1024);
const TOTAL_IMAGES_LIMIT_MB = MAX_TICKED_IMAGES_TOTAL_BYTES / (1024 * 1024);

/**
 * The data URLs for ticked image ids (#382, #682), in tick order, or
 * a refused result naming why: an id that is not the caller's own
 * image for this target, an image that cannot be read as the caller
 * or whose bytes are not a PNG, JPEG or WebP, or images past the size
 * bounds above. The turn is then refused whole, nothing partial
 * reaches the model, and no other folder is fetched. Each image's
 * data URL is typed by its sniffed bytes, not its filename.
 */
export async function loadTickedImageDataUrls(
  context: TickedImageContext,
  documentIds: readonly string[],
): Promise<TickedImageLoadResult> {
  const urls: string[] = [];
  let totalBytes = 0;
  for (const documentId of documentIds) {
    if (
      imageMimeTypeForDocumentId(documentId) === null ||
      !isOwnBuilderDocumentId(documentId, context.userId, context.documentFolder)
    ) {
      return {
        ok: false,
        reason: "not-own",
        message:
          "One of the ticked images is not your own upload for this target.",
      };
    }
    const response = await fetchStoredDocument(
      context.env,
      context.callerToken,
      context.fetchImpl,
      documentId,
      context.signal,
    );
    if (!response) {
      return {
        ok: false,
        reason: "unreadable",
        message:
          "One of the ticked images could not be read. Try uploading it again.",
      };
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch {
      return {
        ok: false,
        reason: "unreadable",
        message:
          "One of the ticked images could not be read. Try uploading it again.",
      };
    }
    totalBytes += bytes.length;
    if (bytes.length > MAX_TICKED_IMAGE_BYTES) {
      return {
        ok: false,
        reason: "too-large",
        message: `One of the ticked images is over the ${PER_IMAGE_LIMIT_MB} MB limit for a single image.`,
      };
    }
    if (totalBytes > MAX_TICKED_IMAGES_TOTAL_BYTES) {
      return {
        ok: false,
        reason: "too-large",
        message: `The ticked images together are over the ${TOTAL_IMAGES_LIMIT_MB} MB limit for one message.`,
      };
    }
    const mimeType = sniffImageMimeType(bytes);
    if (mimeType === null) {
      return {
        ok: false,
        reason: "unreadable",
        message: "One of the ticked images is not a PNG, JPEG or WebP image.",
      };
    }
    urls.push(`data:${mimeType};base64,${bytesToBase64(bytes)}`);
  }
  return { ok: true, urls };
}

/** What one `read_document` call reads against, for one chat turn. */
export interface DocumentReadContext {
  env: BuilderEnv;
  callerToken: string;
  fetchImpl: UpstreamFetch;
  userId: string;
  /**
   * The target's folder segment: the ruleset id, or
   * `playset-<playset id>` for a playset target (#378).
   */
  documentFolder: string;
  /** The ids ticked for this request (decision #328). */
  documentIds: readonly string[];
  /** Per-turn piece cache, so a document is fetched once per reply. */
  cache: Map<string, string[] | null>;
  signal?: AbortSignal;
}

function toolResult(payload: Record<string, unknown>): string {
  return JSON.stringify(payload);
}

/**
 * Runs one `read_document` call and returns the tool result's text:
 * the piece, its index and the piece count on success; a not-found
 * answer for anything the caller may not read (another user's
 * document, an unticked one, a missing file) — never the document,
 * and for the bound failures not even a storage fetch.
 */
export async function readDocumentPiece(
  context: DocumentReadContext,
  rawArguments: string,
): Promise<string> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArguments);
  } catch {
    return toolResult({ error: "Document not found." });
  }
  if (!parsed || typeof parsed !== "object") {
    return toolResult({ error: "Document not found." });
  }
  const { documentId, piece } = parsed as Record<string, unknown>;
  if (
    typeof documentId !== "string" ||
    !context.documentIds.includes(documentId) ||
    !isOwnBuilderDocumentId(documentId, context.userId, context.documentFolder)
  ) {
    return toolResult({ error: "Document not found." });
  }

  let pieces = context.cache.get(documentId);
  if (pieces === undefined) {
    pieces = await loadDocumentPieces(
      context.env,
      context.callerToken,
      context.fetchImpl,
      documentId,
      context.signal,
    );
    context.cache.set(documentId, pieces);
  }
  if (pieces === null) {
    return toolResult({ error: "Document not found.", documentId });
  }
  const pieceCount = pieces.length;
  if (
    typeof piece !== "number" ||
    !Number.isInteger(piece) ||
    piece < 0 ||
    piece >= pieceCount
  ) {
    return toolResult({ error: "Piece not found.", documentId, pieceCount });
  }
  return toolResult({
    documentId,
    piece,
    pieceCount,
    text: pieces[piece],
  });
}

/**
 * The `read_document` tool offered to the model: one call reads one
 * piece of one ticked document, addressed by the id the system
 * prompt lists for this conversation and the zero-based piece index.
 */
export const READ_DOCUMENT_TOOL: UpstreamToolDefinition = {
  name: READ_DOCUMENT_TOOL_NAME,
  description:
    "Read one piece of a document the creator ticked for this " +
    "conversation. Pieces are numbered from 0; each result names " +
    "the piece count, so read piece by piece until you have what " +
    "you need. Only the listed document ids can be read.",
  parameters: {
    type: "object",
    properties: {
      documentId: {
        type: "string",
        description:
          "The id of a ticked document, exactly as listed for this " +
          "conversation.",
      },
      piece: {
        type: "integer",
        minimum: 0,
        description: "The zero-based piece to read.",
      },
    },
    required: ["documentId", "piece"],
  },
};
