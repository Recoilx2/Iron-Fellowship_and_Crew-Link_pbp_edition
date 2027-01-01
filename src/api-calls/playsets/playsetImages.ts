import { getSupabaseClient } from "config/supabase.config";
import {
  BUILDER_DOCUMENTS_BUCKET,
  playsetBuilderDocumentPath,
} from "api-calls/rulesets/builderDocuments";
import {
  downloadItemImageBlob,
  itemImageFilePath,
  removeItemImageFile,
  uploadItemImageFile,
} from "api-calls/storage/itemImageStorage";
import {
  MAX_MAP_BACKGROUND_DIMENSION,
  MAX_UPLOAD_DIMENSION,
} from "api-calls/storage/shrinkImage";

/**
 * Image files in the private `playset-images` bucket, one folder per
 * playset item: playset-images/<playsetId>/<itemId>/<filename> (#485).
 * The bucket's access rules let only the playset's creator read or write
 * them. Large images are shrunk in the browser before upload.
 */

export const PLAYSET_IMAGES_BUCKET = "playset-images";

/** The adventure picture library's bucket (#832), one folder per adventure. */
export const PICTURE_LIBRARY_BUCKET = "picture-library";

export function playsetImageFilePath(
  playsetId: string,
  itemId: string,
  filename: string
): string {
  return itemImageFilePath(playsetId, itemId, filename);
}

export function uploadPlaysetImageFile(
  playsetId: string,
  itemId: string,
  image: File,
  maxDimension: number = MAX_UPLOAD_DIMENSION
): Promise<string> {
  return uploadItemImageFile(
    PLAYSET_IMAGES_BUCKET,
    playsetId,
    itemId,
    image,
    maxDimension
  );
}

const IMAGE_CONTENT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  avif: "image/avif",
  bmp: "image/bmp",
  ico: "image/x-icon",
};

/**
 * Uploads one image's bytes as stored, with no shrinking (#386
 * playset import): the export's files were already shrunk when first
 * uploaded, so the importer stores them again whole under the new
 * item, with the content type its filename extension names.
 */
export async function uploadPlaysetImageBytes(
  playsetId: string,
  itemId: string,
  filename: string,
  bytes: Uint8Array
): Promise<void> {
  const extension = filename.split(".").pop()?.toLowerCase() ?? "";
  const contentType = IMAGE_CONTENT_TYPES[extension];
  const path = playsetImageFilePath(playsetId, itemId, filename);
  const { error } = await getSupabaseClient()
    .storage.from(PLAYSET_IMAGES_BUCKET)
    .upload(path, new Blob([bytes], contentType ? { type: contentType } : undefined), {
      upsert: true,
      ...(contentType ? { contentType } : {}),
    });
  if (error) {
    throw error;
  }
}

/** Downloads one stored image as a blob, with the creator's own token. */
function downloadPlaysetImageBlob(
  playsetId: string,
  itemId: string,
  filename: string
): Promise<Blob> {
  return downloadItemImageBlob(
    PLAYSET_IMAGES_BUCKET,
    playsetId,
    itemId,
    filename,
    "Failed to load playset image."
  );
}

/**
 * Downloads one stored image's bytes (#385 playset export).
 */
export async function downloadPlaysetImageBytes(
  playsetId: string,
  itemId: string,
  filename: string
): Promise<Uint8Array> {
  const blob = await downloadPlaysetImageBlob(playsetId, itemId, filename);
  return new Uint8Array(await blob.arrayBuffer());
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
  const blob = await downloadPlaysetImageBlob(playsetId, itemId, filename);
  return URL.createObjectURL(blob);
}

/**
 * Copies one uploaded builder image into this bucket as one playset
 * item's stored image (#383): the bytes are downloaded from the
 * builder-documents folder the creator uploaded them to and
 * uploaded under `playset-images/<playsetId>/<itemId>/<filename>`,
 * with the creator's own rights throughout, as the playset-start
 * copies do (#373). Unlike the import's byte-for-byte copies, the
 * builder's upload was never shrunk, so the copy shrinks it first as
 * a map background (#682) through the same upload path every other
 * playset image takes, and refuses it when it is still over the size
 * limit after shrinking. A missing upload fails the download, so
 * a proposal naming a vanished image cannot be applied.
 */
export async function copyBuilderImageToPlaysetImage(params: {
  uid: string;
  playsetId: string;
  itemId: string;
  filename: string;
}): Promise<void> {
  const { data, error } = await getSupabaseClient()
    .storage.from(BUILDER_DOCUMENTS_BUCKET)
    .download(
      playsetBuilderDocumentPath(params.uid, params.playsetId, params.filename)
    );
  if (error || !data) {
    throw error ?? new Error("Failed to load the uploaded image.");
  }
  const file = new File([data], params.filename, {
    type: data.type || "application/octet-stream",
  });
  await uploadPlaysetImageFile(
    params.playsetId,
    params.itemId,
    file,
    MAX_MAP_BACKGROUND_DIMENSION
  );
}

const STORAGE_LIST_PAGE_SIZE = 100;

interface StorageListEntry {
  name: string;
  id: string | null;
}

/**
 * Every entry under a storage prefix, page by page: a single list call
 * caps at one page, so a folder holding more than a page would otherwise
 * be only partly seen (and partly deleted).
 */
async function listAllStorageEntries(
  bucket: string,
  prefix: string
): Promise<StorageListEntry[]> {
  const entries: StorageListEntry[] = [];
  let offset = 0;
  for (;;) {
    const { data, error } = await getSupabaseClient()
      .storage.from(bucket)
      .list(prefix, { limit: STORAGE_LIST_PAGE_SIZE, offset });
    if (error) {
      throw error;
    }
    const page = data ?? [];
    entries.push(...page);
    if (page.length < STORAGE_LIST_PAGE_SIZE) {
      return entries;
    }
    offset += page.length;
  }
}

/** The filenames stored under one playset item's folder. */
export async function listPlaysetImageFiles(
  playsetId: string,
  itemId: string
): Promise<string[]> {
  const files = await listAllStorageEntries(
    PLAYSET_IMAGES_BUCKET,
    `${playsetId}/${itemId}`
  );
  return files.map((file) => file.name);
}

export function removePlaysetImageFile(
  playsetId: string,
  itemId: string,
  filename: string
): Promise<void> {
  return removeItemImageFile(PLAYSET_IMAGES_BUCKET, playsetId, itemId, filename);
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
 * Removes every object under one folder in one bucket, folder by
 * folder, throwing when a listing or the removal fails so callers
 * deleting a row can stop first (#833).
 */
export async function deleteStorageFolder(
  bucket: string,
  prefix: string
): Promise<void> {
  const paths: string[] = [];
  const collect = async (folder: string): Promise<void> => {
    for (const entry of await listAllStorageEntries(bucket, folder)) {
      if (entry.id) {
        paths.push(`${folder}/${entry.name}`);
      } else {
        await collect(`${folder}/${entry.name}`);
      }
    }
  };
  await collect(prefix);
  if (paths.length === 0) {
    return;
  }
  const { error: removeError } = await getSupabaseClient()
    .storage.from(bucket)
    .remove(paths);
  if (removeError) {
    throw removeError;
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
  await deleteStorageFolder(PLAYSET_IMAGES_BUCKET, playsetId);
}
