/**
 * Reading callers' own stored files back from private storage, shared by
 * the AI functions (tickets #382, #414, #994): the builder's documents
 * and ticked images and the GM assistant's message images are all read
 * with the caller's own JWT — so the bucket rules stay the only gate —
 * and an image travels to the model as a data URL typed by its bytes.
 *
 * One place sizes and types an image read: the per-image and per-turn
 * bounds below, and the sniffed-as type. Each caller keeps only what is
 * its own: which bucket and paths are theirs (the builder's own-folder
 * check, the assistant's own-conversation check, done before this read)
 * and how a refusal is worded for its user. Split out of
 * `builder/documents.ts` and `gm-assistant/messageImages.ts`, which once
 * carried two copies of this read that could drift apart (#994).
 */
import { bytesToBase64 } from "./base64.ts";
import type { UpstreamFetch } from "./upstream.ts";

/** What a stored-file read runs against. */
export interface StoredFileContext {
  supabaseUrl: string;
  anonKey: string;
  callerToken: string;
  fetchImpl: UpstreamFetch;
  signal?: AbortSignal;
}

/**
 * One stored object's response, or null when it cannot be read as the
 * caller (a failed fetch, or storage answering anything but 2xx). The
 * read rides the caller's JWT to the storage API, so the bucket rules
 * answer for anything a caller missed.
 */
export async function fetchStoredObject(
  context: StoredFileContext,
  bucket: string,
  path: string,
): Promise<Response | null> {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  let response: Response;
  try {
    const headers = new Headers();
    headers.set("apikey", context.anonKey);
    headers.set("Authorization", `Bearer ${context.callerToken}`);
    response = await context.fetchImpl(
      `${context.supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/${bucket}/${encoded}`,
      { headers, signal: context.signal },
    );
  } catch {
    return null;
  }
  return response.ok ? response : null;
}

/** The magic bytes each supported image type starts with (#682, #994). */
const PNG_MAGIC_BYTES = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const JPEG_MAGIC_BYTES = [0xff, 0xd8, 0xff] as const;
const GIF_MAGIC_BYTES = [0x47, 0x49, 0x46, 0x38] as const; // "GIF8"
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
 * The MIME type an image's bytes sniff as, read from their magic bytes
 * rather than their filename: PNG, JPEG, GIF or WebP — the types the
 * buckets take. Null when the bytes match none: a file named `.png`
 * holding something else is refused, never mislabelled as an image it
 * is not, and never typed `image/png` by its name.
 */
export function sniffImageMimeType(bytes: Uint8Array): string | null {
  if (hasMagicBytes(bytes, PNG_MAGIC_BYTES)) return "image/png";
  if (hasMagicBytes(bytes, JPEG_MAGIC_BYTES)) return "image/jpeg";
  // "GIF8" then "7a" or "9a" (GIF87a / GIF89a).
  if (
    hasMagicBytes(bytes, GIF_MAGIC_BYTES) &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return "image/gif";
  }
  if (
    hasMagicBytes(bytes, RIFF_MAGIC_BYTES) &&
    hasMagicBytes(bytes, WEBP_MAGIC_BYTES, 8)
  ) {
    return "image/webp";
  }
  return null;
}

/**
 * The deployment's per-image cap in bytes: the CHAT_IMAGE_MAX_MB setting
 * the image buckets' caps are set from (10 MB when it is missing or
 * broken — anything but a positive integer, as the deployment start
 * checks require), read from the runtime's environment (Deno's env in
 * the Edge Runtime, Node's process env under the tests). Reading the
 * same setting means a larger deployment cap cannot pass the upload
 * and then fail the vision turn here (#1237).
 */
function configuredMaxImageBytes(): number {
  const host = globalThis as unknown as {
    Deno?: { env?: { get?: (name: string) => string | undefined } };
    process?: { env?: Record<string, string | undefined> };
  };
  const raw =
    host.Deno?.env?.get?.("CHAT_IMAGE_MAX_MB") ??
    host.process?.env?.CHAT_IMAGE_MAX_MB;
  if (!raw || !/^[1-9]\d*$/.test(raw)) {
    return 10 * 1024 * 1024;
  }
  return Number.parseInt(raw, 10) * 1024 * 1024;
}

/**
 * The size bounds one turn's images must stay inside: no single image
 * past the per-image cap above, and no more than 25 MB of image bytes
 * in a turn — the server never trusts the bucket cap alone, and an
 * unbounded set would build a base64 payload far past what one model
 * request can carry.
 */
export const MAX_STORED_IMAGE_BYTES = configuredMaxImageBytes();
export const MAX_STORED_IMAGES_TOTAL_BYTES = 25 * 1024 * 1024;

/**
 * The image extensions a stored path may name, GIF included: the
 * assistant's bucket takes animated GIFs untouched (#413). The builder
 * keeps its own narrower list in its protocol (#382); either way the
 * bytes themselves are sniffed before anything reaches a model.
 */
const IMAGE_PATH_EXTENSIONS = [".png", ".jpg", ".jpeg", ".gif", ".webp"];

/** True when a stored path names an image file by its extension. */
export function isImageStoragePath(path: string): boolean {
  const lower = path.toLowerCase();
  return IMAGE_PATH_EXTENSIONS.some((extension) => lower.endsWith(extension));
}

/** Why a stored-image read refused a turn whole. */
export type StoredImageLoadResult =
  | { ok: true; urls: string[] }
  | {
      ok: false;
      reason: "not-image" | "unreadable" | "too-large";
      /** Which bound a too-large refusal crossed. */
      limit?: "single" | "total";
    };

/** What loading one turn's stored images reads against. */
export interface StoredImageContext extends StoredFileContext {
  bucket: string;
  /**
   * Which of the caller's paths may be images at all; defaults to the
   * image extensions above. A caller with a narrower gate (the builder's
   * own ticked-image list) passes its own.
   */
  acceptsPath?: (path: string) => boolean;
  /**
   * The sniffed types this caller serves; defaults to every type the
   * sniff names. A caller whose bucket takes a narrower set (the
   * builder's PNG, JPEG and WebP, #682) passes its own, so bytes of a
   * type it does not serve are refused as not-image however they are
   * named — exactly as a path outside its gate is.
   */
  mimeTypes?: readonly string[];
}

/**
 * The data URLs for one turn's stored images, in the order given, or a
 * refused result naming why: a path that is not an image, one that
 * cannot be read as the caller, bytes that sniff as no image type, or
 * images past the size bounds above. The turn is then refused whole —
 * nothing partial reaches the model. Each data URL is typed by its
 * sniffed bytes, not its filename.
 */
export async function loadStoredImageDataUrls(
  context: StoredImageContext,
  paths: readonly string[],
): Promise<StoredImageLoadResult> {
  const acceptsPath = context.acceptsPath ?? isImageStoragePath;
  const urls: string[] = [];
  let totalBytes = 0;
  for (const path of paths) {
    if (!acceptsPath(path)) return { ok: false, reason: "not-image" };
    const response = await fetchStoredObject(context, context.bucket, path);
    if (!response) return { ok: false, reason: "unreadable" };
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch {
      return { ok: false, reason: "unreadable" };
    }
    totalBytes += bytes.length;
    if (bytes.length > MAX_STORED_IMAGE_BYTES) {
      return { ok: false, reason: "too-large", limit: "single" };
    }
    if (totalBytes > MAX_STORED_IMAGES_TOTAL_BYTES) {
      return { ok: false, reason: "too-large", limit: "total" };
    }
    const mimeType = sniffImageMimeType(bytes);
    if (
      mimeType === null ||
      (context.mimeTypes && !context.mimeTypes.includes(mimeType))
    ) {
      return { ok: false, reason: "not-image" };
    }
    urls.push(`data:${mimeType};base64,${bytesToBase64(bytes)}`);
  }
  return { ok: true, urls };
}
