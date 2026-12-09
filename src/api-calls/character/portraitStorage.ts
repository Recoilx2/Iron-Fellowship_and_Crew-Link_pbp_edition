import { getSupabaseClient } from "config/supabase.config";
import {
  imageSizeError,
  MAX_FILE_SIZE,
  MAX_FILE_SIZE_LABEL,
} from "api-calls/storage/imageLimits";
import { shrinkImageFile } from "api-calls/storage/shrinkImage";

/**
 * Portrait files in the private `portraits` bucket, one folder per owner:
 * portraits/<ownerId>/<characterId>/<filename>. Access rules on the bucket
 * let only the owner write; the owner and the character's campaign members
 * may read. Large images are shrunk in the browser before upload.
 */

export const PORTRAITS_BUCKET = "portraits";

// Selection cap for the portrait pickers: the deployment's image size limit
// (see imageLimits.ts). Large images are shrunk in the browser before upload
// (see shrinkImage.ts); this only stops files no browser should be asked to
// decode.
export const MAX_PORTRAIT_SELECTION_BYTES = MAX_FILE_SIZE;
export const MAX_PORTRAIT_SELECTION_LABEL = MAX_FILE_SIZE_LABEL;

export function portraitFilePath(
  uid: string,
  characterId: string,
  filename: string
): string {
  return `${uid}/${characterId}/${filename}`;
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
  const path = portraitFilePath(uid, characterId, shrunk.name);
  const { error } = await getSupabaseClient()
    .storage.from(PORTRAITS_BUCKET)
    .upload(path, shrunk, { upsert: true, contentType: shrunk.type });
  if (error) {
    throw error;
  }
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
  const { data, error } = await getSupabaseClient()
    .storage.from(PORTRAITS_BUCKET)
    .download(portraitFilePath(uid, characterId, filename));
  if (error || !data) {
    throw error ?? new Error("Failed to load character portrait.");
  }
  return URL.createObjectURL(data);
}

export async function removePortraitFile(
  uid: string,
  characterId: string,
  filename: string
): Promise<void> {
  const { error } = await getSupabaseClient()
    .storage.from(PORTRAITS_BUCKET)
    .remove([portraitFilePath(uid, characterId, filename)]);
  if (error) {
    throw error;
  }
}
