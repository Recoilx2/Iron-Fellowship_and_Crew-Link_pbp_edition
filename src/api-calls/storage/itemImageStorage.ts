import { getSupabaseClient } from "config/supabase.config";
import { imageSizeError } from "api-calls/storage/imageLimits";
import {
  MAX_UPLOAD_DIMENSION,
  shrinkImageFile,
} from "api-calls/storage/shrinkImage";

/**
 * Image files in a private bucket, one folder per item:
 * <bucket>/<ownerId>/<itemId>/<filename>. The world images and the
 * playset images both store them this way, each in its own bucket
 * (the bucket's access rules differ; these helpers don't).
 */

export function itemImageFilePath(
  ownerId: string,
  itemId: string,
  filename: string
): string {
  return `${ownerId}/${itemId}/${filename}`;
}

/**
 * Shrinks the image in the browser, refuses it when it is still over the
 * size limit, then uploads it (replacing a file of the same name).
 * Returns the stored filename.
 */
export async function uploadItemImageFile(
  bucket: string,
  ownerId: string,
  itemId: string,
  image: File,
  maxDimension: number = MAX_UPLOAD_DIMENSION
): Promise<string> {
  const shrunk = await shrinkImageFile(image, maxDimension);
  const tooLarge = imageSizeError(shrunk.size);
  if (tooLarge) {
    throw new Error(tooLarge);
  }
  const path = itemImageFilePath(ownerId, itemId, shrunk.name);
  const { error } = await getSupabaseClient()
    .storage.from(bucket)
    .upload(path, shrunk, { upsert: true, contentType: shrunk.type });
  if (error) {
    throw error;
  }
  return shrunk.name;
}

/** Downloads one stored image as a blob, with the viewer's own token. */
export async function downloadItemImageBlob(
  bucket: string,
  ownerId: string,
  itemId: string,
  filename: string,
  failureMessage: string
): Promise<Blob> {
  const { data, error } = await getSupabaseClient()
    .storage.from(bucket)
    .download(itemImageFilePath(ownerId, itemId, filename));
  if (error || !data) {
    throw error ?? new Error(failureMessage);
  }
  return data;
}

export async function removeItemImageFile(
  bucket: string,
  ownerId: string,
  itemId: string,
  filename: string
): Promise<void> {
  const { error } = await getSupabaseClient()
    .storage.from(bucket)
    .remove([itemImageFilePath(ownerId, itemId, filename)]);
  if (error) {
    throw error;
  }
}
