import {
  downloadItemImageBlob,
  itemImageFilePath,
  removeItemImageFile,
  uploadItemImageFile,
} from "api-calls/storage/itemImageStorage";
import { MAX_UPLOAD_DIMENSION } from "api-calls/storage/shrinkImage";

/**
 * Image files in the private `world-images` bucket, one folder per world
 * item: world-images/<worldId>/<itemId>/<filename>. The bucket's access
 * rules let only the world's GMs write; the world's viewers may read.
 * Large images are shrunk in the browser before upload.
 */

export const WORLD_IMAGES_BUCKET = "world-images";

export function worldImageFilePath(
  worldId: string,
  itemId: string,
  filename: string
): string {
  return itemImageFilePath(worldId, itemId, filename);
}

export function uploadWorldImageFile(
  worldId: string,
  itemId: string,
  image: File,
  maxDimension: number = MAX_UPLOAD_DIMENSION
): Promise<string> {
  return uploadItemImageFile(
    WORLD_IMAGES_BUCKET,
    worldId,
    itemId,
    image,
    maxDimension
  );
}

/**
 * Loads the image's bytes with the viewer's own token (RS256;
 * ticket #152) and returns an object URL for it. Storage's signed-URL flow
 * is gone: its tokens were HMAC-signed, and the stack's verifier refuses
 * HMAC. The object URL holds the bytes until revoked — the caller owns
 * that (the world stores revoke when they replace a URL).
 */
export async function getWorldImageUrl(
  worldId: string,
  itemId: string,
  filename: string
): Promise<string> {
  const blob = await downloadItemImageBlob(
    WORLD_IMAGES_BUCKET,
    worldId,
    itemId,
    filename,
    "Failed to load world image."
  );
  return URL.createObjectURL(blob);
}

export function removeWorldImageFile(
  worldId: string,
  itemId: string,
  filename: string
): Promise<void> {
  return removeItemImageFile(WORLD_IMAGES_BUCKET, worldId, itemId, filename);
}
