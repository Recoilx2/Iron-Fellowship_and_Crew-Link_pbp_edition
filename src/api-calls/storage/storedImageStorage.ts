import { getSupabaseClient } from "config/supabase.config";

/**
 * The one storage shell for images kept in a private bucket under two
 * folders and a filename: `<bucket>/<firstFolder>/<secondFolder>/<filename>`.
 * Every image surface stores them this way (item images, portraits, chat
 * attachments, assistant attachments); only the bucket, the folders and the
 * access rules on the bucket differ, so the path, upload, removal and load
 * handling lives once, here. Each surface keeps a thin adapter naming its
 * bucket and folders, and adds only its own rules (shrinking, size caps,
 * accepted types) around these helpers.
 */

/** A stored image's path: two folders and the filename under them. */
export function storedImagePath(
  firstFolder: string,
  secondFolder: string,
  filename: string
): string {
  return `${firstFolder}/${secondFolder}/${filename}`;
}

/** Uploads one image file at a path, replacing a file of the same name. */
export async function uploadStoredImage(
  bucket: string,
  path: string,
  file: File
): Promise<void> {
  const { error } = await getSupabaseClient()
    .storage.from(bucket)
    .upload(path, file, { upsert: true, contentType: file.type });
  if (error) {
    throw error;
  }
}

/** Discards one stored image from the bucket. */
export async function removeStoredImage(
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
 * Downloads one stored image's bytes with the caller's own token, so the
 * bucket's access rules answer, never the browser.
 */
export async function downloadStoredImage(
  bucket: string,
  path: string,
  failureMessage: string
): Promise<Blob> {
  const { data, error } = await getSupabaseClient()
    .storage.from(bucket)
    .download(path);
  if (error || !data) {
    throw error ?? new Error(failureMessage);
  }
  return data;
}

/**
 * Loads one stored image's bytes and returns an object URL for them. The
 * object URL holds the bytes until revoked -- the caller owns that.
 */
export async function getStoredImageUrl(
  bucket: string,
  path: string,
  failureMessage: string
): Promise<string> {
  const data = await downloadStoredImage(bucket, path, failureMessage);
  return URL.createObjectURL(data);
}
