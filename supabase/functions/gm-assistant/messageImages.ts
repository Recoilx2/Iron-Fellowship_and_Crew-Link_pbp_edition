/**
 * The images a GM's message carries, read back for the vision model
 * (spec #251, ticket #414): each stored path becomes a data URL the model
 * receives as an `image_url` part, in the order the GM attached them.
 *
 * Security: every read carries the caller's own JWT to the storage API, so
 * the bucket's rules — an image is readable exactly by the GM who owns the
 * conversation it sits under — stay the only gate; the service role is
 * never used and the bytes never leave this turn. The chat path has already
 * checked each path names the caller's own folder of this conversation
 * (#413), and this module refuses anything that is not an image file or is
 * larger than the bounds below, so a partial turn never reaches the model:
 * it answers null and the turn fails generically, exactly as the builder's
 * ticked images do (#382).
 */
import type { GmAssistantEnv, UpstreamFetch } from "./env.ts";
import { ASSISTANT_IMAGES_BUCKET } from "./protocol.ts";
import { bytesToBase64 } from "../_shared/ai/base64.ts";

/**
 * The MIME type each accepted image extension names. The bucket's own
 * allowed types are these four (#413), so a stored image always has one.
 */
const IMAGE_MIME_TYPES: ReadonlyArray<readonly [string, string]> = [
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".gif", "image/gif"],
  [".webp", "image/webp"],
];

/**
 * The size bounds one message's images must stay inside: no single image
 * past the 10 MB the bucket allows an upload, and no more than 25 MB of
 * image bytes in a message — the same bounds the builder's ticked images
 * use, since one base64 payload past them is more than one model request
 * can carry. The bucket cap is the backstop; the server never trusts it.
 */
export const MAX_MESSAGE_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_MESSAGE_IMAGES_TOTAL_BYTES = 25 * 1024 * 1024;

/** The MIME type a stored image's filename names, or null for no image. */
export function imageMimeTypeForPath(path: string): string | null {
  const lower = path.toLowerCase();
  for (const [extension, mimeType] of IMAGE_MIME_TYPES) {
    if (lower.endsWith(extension)) return mimeType;
  }
  return null;
}

/** What one message's image read runs against. */
export interface MessageImageContext {
  env: GmAssistantEnv;
  callerToken: string;
  fetchImpl: UpstreamFetch;
  signal?: AbortSignal;
}

/**
 * The data URLs for one message's stored images, in attach order, or null
 * when any of them is not an image, cannot be read as the caller, or the
 * set passes the size bounds — the turn is then refused whole and nothing
 * partial reaches the model.
 */
export async function loadMessageImageDataUrls(
  context: MessageImageContext,
  paths: readonly string[],
): Promise<string[] | null> {
  const urls: string[] = [];
  let totalBytes = 0;
  for (const path of paths) {
    const mimeType = imageMimeTypeForPath(path);
    if (mimeType === null) return null;
    let response: Response;
    try {
      const headers = new Headers();
      headers.set("apikey", context.env.anonKey);
      headers.set("Authorization", `Bearer ${context.callerToken}`);
      const encoded = path.split("/").map(encodeURIComponent).join("/");
      response = await context.fetchImpl(
        `${context.env.supabaseUrl.replace(/\/+$/, "")}/storage/v1/object/${ASSISTANT_IMAGES_BUCKET}/${encoded}`,
        { headers, signal: context.signal },
      );
    } catch {
      return null;
    }
    if (!response.ok) return null;
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await response.arrayBuffer());
    } catch {
      return null;
    }
    totalBytes += bytes.length;
    if (
      bytes.length > MAX_MESSAGE_IMAGE_BYTES ||
      totalBytes > MAX_MESSAGE_IMAGES_TOTAL_BYTES
    ) {
      return null;
    }
    urls.push(`data:${mimeType};base64,${bytesToBase64(bytes)}`);
  }
  return urls;
}
