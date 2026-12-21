import { getSupabaseClient } from "config/supabase.config";
import { imageSizeError } from "api-calls/storage/imageLimits";
import {
  MAX_UPLOAD_DIMENSION,
  shrinkImageFile,
} from "api-calls/storage/shrinkImage";

/**
 * Image files in the private `playset-images` bucket, one folder per
 * playset item: playset-images/<playsetId>/<itemId>/<filename> (#485).
 * The bucket's access rules let only the playset's creator read or write
 * them. Large images are shrunk in the browser before upload.
 */

export const PLAYSET_IMAGES_BUCKET = "playset-images";

export function playsetImageFilePath(
  playsetId: string,
  itemId: string,
  filename: string
): string {
  return `${playsetId}/${itemId}/${filename}`;
}

export async function uploadPlaysetImageFile(
  playsetId: string,
  itemId: string,
  image: File,
  maxDimension: number = MAX_UPLOAD_DIMENSION
): Promise<string> {
  const shrunk = await shrinkImageFile(image, maxDimension);
  const tooLarge = imageSizeError(shrunk.size);
  if (tooLarge) {
    throw new Error(tooLarge);
  }
  const path = playsetImageFilePath(playsetId, itemId, shrunk.name);
  const { error } = await getSupabaseClient()
    .storage.from(PLAYSET_IMAGES_BUCKET)
    .upload(path, shrunk, { upsert: true, contentType: shrunk.type });
  if (error) {
    throw error;
  }
  return shrunk.name;
}

/**
 * Loads the image's bytes with the creator's own token and returns an
 * object URL for it, as the world images do (see worldImageStorage.ts).
 * The object URL holds the bytes until revoked — the caller owns that.
 */
export async function getPlaysetImageUrl(
  playsetId: string,
  itemId: string,
  filename: string
): Promise<string> {
  const { data, error } = await getSupabaseClient()
    .storage.from(PLAYSET_IMAGES_BUCKET)
    .download(playsetImageFilePath(playsetId, itemId, filename));
  if (error || !data) {
    throw error ?? new Error("Failed to load playset image.");
  }
  return URL.createObjectURL(data);
}

/** The filenames stored under one playset item's folder. */
export async function listPlaysetImageFiles(
  playsetId: string,
  itemId: string
): Promise<string[]> {
  const { data, error } = await getSupabaseClient()
    .storage.from(PLAYSET_IMAGES_BUCKET)
    .list(`${playsetId}/${itemId}`);
  if (error) {
    throw error;
  }
  return (data ?? []).map((file) => file.name);
}

export async function removePlaysetImageFile(
  playsetId: string,
  itemId: string,
  filename: string
): Promise<void> {
  const { error } = await getSupabaseClient()
    .storage.from(PLAYSET_IMAGES_BUCKET)
    .remove([playsetImageFilePath(playsetId, itemId, filename)]);
  if (error) {
    throw error;
  }
}

/**
 * Removes every object under one playset item's folder, throwing when the
 * removal fails so callers deleting the item's row can stop first.
 */
export async function deletePlaysetItemImageFolder(
  playsetId: string,
  itemId: string
): Promise<void> {
  const filenames = await listPlaysetImageFiles(playsetId, itemId);
  if (filenames.length === 0) {
    return;
  }
  const { error } = await getSupabaseClient()
    .storage.from(PLAYSET_IMAGES_BUCKET)
    .remove(
      filenames.map((filename) =>
        playsetImageFilePath(playsetId, itemId, filename)
      )
    );
  if (error) {
    throw error;
  }
}

/**
 * Removes every object under a playset's whole folder (every item folder
 * in it), throwing when a listing or the removal fails so callers
 * deleting the playset's row can stop first.
 */
export async function deletePlaysetImageFolder(
  playsetId: string
): Promise<void> {
  const client = getSupabaseClient();
  const { data: entries, error } = await client.storage
    .from(PLAYSET_IMAGES_BUCKET)
    .list(playsetId);
  if (error) {
    throw error;
  }
  const paths: string[] = [];
  for (const entry of entries ?? []) {
    if (entry.id) {
      paths.push(`${playsetId}/${entry.name}`);
      continue;
    }
    const { data: nested, error: nestedError } = await client.storage
      .from(PLAYSET_IMAGES_BUCKET)
      .list(`${playsetId}/${entry.name}`);
    if (nestedError) {
      throw nestedError;
    }
    for (const file of nested ?? []) {
      paths.push(`${playsetId}/${entry.name}/${file.name}`);
    }
  }
  if (paths.length === 0) {
    return;
  }
  const { error: removeError } = await client.storage
    .from(PLAYSET_IMAGES_BUCKET)
    .remove(paths);
  if (removeError) {
    throw removeError;
  }
}
