import {
  bucketImageFilePath,
  getBucketImageUrl,
  removeBucketImage,
  uploadBucketImage,
} from "api-calls/storage/bucketImages";

/**
 * Attachment files in the private `chat-images` bucket, one folder per
 * campaign and post: chat-images/<campaignId>/<postId>/<filename>. The
 * access rules on the bucket let an image read exactly when its post reads
 * (channel members through the visibility check, GMs alone for GM-only
 * roll posts); files waiting for a post read only for their uploader.
 * Uploads land only in a not-yet-posted folder or the uploader's own
 * post, and nobody overwrites a sent file: pending uploads may be
 * retried, but a posted image's bytes are final. Outsiders load nothing.
 *
 * The upload, removal and load handling is the shared bucket-image
 * module's (ticket #991), which the assistant's images use too; this file
 * names only the chat bucket, its folders and its reload cadence.
 */

export const CHAT_IMAGES_BUCKET = "chat-images";

/**
 * Images reload on this cadence (minutes): the bytes are fetched with the
 * viewer's own token, so a member whose access is revoked stops seeing the
 * image by the next reload. The feed re-fetches an image when it shows it
 * again (see ChatPostImages), so reading is never interrupted.
 */
export const CHAT_IMAGE_RELOAD_SECONDS = 10 * 60;

export function chatImageFilePath(
  campaignId: string,
  postId: string,
  filename: string
): string {
  return bucketImageFilePath(campaignId, postId, filename);
}

export function uploadChatImage(
  campaignId: string,
  postId: string,
  image: File
): Promise<string> {
  return uploadBucketImage(CHAT_IMAGES_BUCKET, [campaignId, postId], image);
}

export function removeChatImage(path: string): Promise<void> {
  return removeBucketImage(CHAT_IMAGES_BUCKET, path);
}

/**
 * Loads the image's bytes with the viewer's own token (RS256; ticket #152)
 * and returns an object URL for it. Storage's signed-URL flow is gone: its
 * tokens were HMAC-signed, and the stack's verifier refuses HMAC. The
 * object URL holds the bytes until revoked — the caller owns that (see
 * ChatPostImages, which revokes on reload and unmount).
 */
export function getChatImageUrl(path: string): Promise<string> {
  return getBucketImageUrl(
    CHAT_IMAGES_BUCKET,
    path,
    "Failed to load chat image."
  );
}
