import { imageSizeError } from "api-calls/storage/imageLimits";
import {
  MAX_UPLOAD_DIMENSION,
  shrinkImageFile,
} from "api-calls/storage/shrinkImage";
import {
  downloadStoredImage,
  removeStoredImage,
  storedImagePath,
  uploadStoredImage,
} from "api-calls/storage/storedImageStorage";

/**
 * Image files in a private bucket, one folder per item:
 * <bucket>/<ownerId>/<itemId>/<filename>. The world images and the
 * playset images both store them this way, each in its own bucket
 * (the bucket's access rules differ; these helpers don't). The storage
 * shell is the shared one in storedImageStorage.ts; this file adds only
 * the item images' shrinking and size limit.
 */

export function itemImageFilePath(
  ownerId: string,
  itemId: string,
  filename: string
): string {
  return storedImagePath(ownerId, itemId, filename);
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
  await uploadStoredImage(
    bucket,
    itemImageFilePath(ownerId, itemId, shrunk.name),
    shrunk
  );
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
  return downloadStoredImage(
    bucket,
    itemImageFilePath(ownerId, itemId, filename),
    failureMessage
  );
}

export async function removeItemImageFile(
  bucket: string,
  ownerId: string,
  itemId: string,
  filename: string
): Promise<void> {
  return removeStoredImage(
    bucket,
    itemImageFilePath(ownerId, itemId, filename)
  );
}
