import { imageSizeError } from "api-calls/storage/imageLimits";
import { shrinkImageFile } from "api-calls/storage/shrinkImage";
import {
  getStoredImageUrl,
  removeStoredImage,
  storedImagePath,
  uploadStoredImage,
} from "api-calls/storage/storedImageStorage";

/**
 * Portrait files in the private `portraits` bucket, one folder per owner:
 * portraits/<ownerId>/<characterId>/<filename>. Access rules on the bucket
 * let only the owner write; the owner and the character's campaign members
 * may read. Large images are shrunk in the browser before upload. The
 * storage shell is the shared one in storedImageStorage.ts; this file adds
 * only the portraits' shrinking and size limit.
 */

export const PORTRAITS_BUCKET = "portraits";

export function portraitFilePath(
  uid: string,
  characterId: string,
  filename: string
): string {
  return storedImagePath(uid, characterId, filename);
}

export async function uploadPortraitFile(
  uid: string,
  characterId: string,
  image: File
): Promise<string> {
  const shrunk = await shrinkImageFile(image);
  const tooLarge = imageSizeError(shrunk.size);
  if (tooLarge) {
    throw new Error(tooLarge);
  }
  await uploadStoredImage(
    PORTRAITS_BUCKET,
    portraitFilePath(uid, characterId, shrunk.name),
    shrunk
  );
  return shrunk.name;
}

/**
 * Loads the portrait's bytes with the viewer's own token (RS256;
 * ticket #152) and returns an object URL for it. Storage's signed-URL flow
 * is gone: its tokens were HMAC-signed, and the stack's verifier refuses
 * HMAC. The object URL holds the bytes until revoked — the caller owns
 * that (the portrait store revokes when it replaces a URL).
 */
export async function getPortraitUrl(
  uid: string,
  characterId: string,
  filename: string
): Promise<string> {
  return getStoredImageUrl(
    PORTRAITS_BUCKET,
    portraitFilePath(uid, characterId, filename),
    "Failed to load character portrait."
  );
}

export async function removePortraitFile(
  uid: string,
  characterId: string,
  filename: string
): Promise<void> {
  return removeStoredImage(
    PORTRAITS_BUCKET,
    portraitFilePath(uid, characterId, filename)
  );
}
