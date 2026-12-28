import { getSupabaseClient } from "config/supabase.config";
import {
  MAX_CHAT_IMAGE_BYTES,
  MAX_CHAT_IMAGE_LABEL,
  validateChatImageFile,
} from "api-calls/chat/chatImageLimits";
import { shrinkImageFile } from "api-calls/storage/shrinkImage";

/**
 * The one image upload, removal and load path for the private buckets that
 * hold message attachments (ticket #991): the chat's `chat-images` bucket
 * and the GM assistant's `assistant-images` bucket differ only in their
 * name, their two path folders and their access rules, so the handling
 * lives once, here. Each surface keeps a thin adapter naming its bucket
 * and folders (`chatImages.ts`, `assistantImages.ts`).
 *
 * The selection rules and the size cap are the chat image limits, so the
 * browser and every bucket refuse the same files; large images are shrunk
 * in the browser first, except GIFs, which go up untouched so animations
 * survive (GIFs are already bounded by the selection cap).
 */

/** A stored attachment's path: two folders and the filename under them. */
export function bucketImageFilePath(
  firstFolder: string,
  secondFolder: string,
  filename: string
): string {
  return `${firstFolder}/${secondFolder}/${filename}`;
}

/**
 * Uploads one attached image under the two folders and returns its path.
 * The caller passes a file its selection rules have already accepted; the
 * browser shrinks a large one first, and the bucket backstops the cap and
 * the types on the server.
 */
export async function uploadBucketImage(
  bucket: string,
  folders: readonly [string, string],
  file: File
): Promise<string> {
  const refusal = validateChatImageFile(file);
  if (refusal) {
    throw new Error(refusal);
  }
  const shrunk = file.type === "image/gif" ? file : await shrinkImageFile(file);
  if (shrunk.size > MAX_CHAT_IMAGE_BYTES) {
    throw new Error(
      `Image is too large. The maximum size is ${MAX_CHAT_IMAGE_LABEL}.`
    );
  }
  const path = bucketImageFilePath(folders[0], folders[1], shrunk.name);
  const { error } = await getSupabaseClient()
    .storage.from(bucket)
    .upload(path, shrunk, { upsert: true, contentType: shrunk.type });
  if (error) {
    throw error;
  }
  return path;
}

/** Discards one stored image from the bucket. */
export async function removeBucketImage(
  bucket: string,
  path: string
): Promise<void> {
  const { error } = await getSupabaseClient()
    .storage.from(bucket)
    .remove([path]);
  if (error) {
    throw error;
  }
}

/**
 * Loads one stored image's bytes with the caller's own token and returns an
 * object URL for it: the bucket's access rules answer, never the browser.
 * The object URL holds the bytes until revoked -- the caller owns that.
 */
export async function getBucketImageUrl(
  bucket: string,
  path: string,
  failureMessage: string
): Promise<string> {
  const { data, error } = await getSupabaseClient()
    .storage.from(bucket)
    .download(path);
  if (error || !data) {
    throw error ?? new Error(failureMessage);
  }
  return URL.createObjectURL(data);
}
