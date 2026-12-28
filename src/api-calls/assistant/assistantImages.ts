import { validateChatImageFile } from "api-calls/chat/chatImageLimits";
import {
  bucketImageFilePath,
  getBucketImageUrl,
  removeBucketImage,
  uploadBucketImage,
} from "api-calls/storage/bucketImages";
// One source for the bucket the server reads these images back from for the
// vision model (#414), so the two sides cannot name different buckets.
import { ASSISTANT_IMAGES_BUCKET } from "../../../supabase/functions/gm-assistant/protocol";

/**
 * Images the GM drops into the assistant conversation (spec #251, ticket
 * #413), in the private `assistant-images` bucket, one folder per owning GM
 * and conversation: assistant-images/<uid>/<conversationId>/<filename>.
 *
 * The bucket's rules let an image read and write exactly when its first
 * folder is the caller and its second is a conversation the caller owns, so
 * another member of the campaign -- a player, or a co-GM -- reads nothing,
 * like the conversation itself. A message carries its attachments as
 * `image_paths`; an image dropped before sending is uploaded at once (so
 * sending is instant) and discarded when it is removed from the next
 * message. The upload, removal and load handling is the shared
 * bucket-image module's (ticket #991), which the chat's images use too;
 * this file names only the assistant bucket and its folders.
 */

// The bucket's name is the wire protocol's (#414): the server reads these
// images back from exactly this bucket, so it is named once, there.
export { ASSISTANT_IMAGES_BUCKET };

export function assistantImageFilePath(
  uid: string,
  conversationId: string,
  filename: string
): string {
  return bucketImageFilePath(uid, conversationId, filename);
}

/**
 * Refuses files outside the chat image types or over the chat image size
 * cap, with the message the thread shows; returns null when the file may
 * attach. The rules are the composer's own, so an image the chat refuses is
 * refused here too.
 */
export function validateAssistantImageFile(file: File): string | null {
  return validateChatImageFile(file);
}

/**
 * Uploads one attached image into the GM's folder of the conversation and
 * returns its path. The caller passes the file its selection rules have
 * already accepted; the browser shrinks a large one first, and the bucket
 * backstops the cap and the types on the server.
 */
export function uploadAssistantImage(
  uid: string,
  conversationId: string,
  file: File
): Promise<string> {
  return uploadBucketImage(ASSISTANT_IMAGES_BUCKET, [uid, conversationId], file);
}

/** Discards an image the GM removed before sending, or a whole message's. */
export function removeAssistantImage(path: string): Promise<void> {
  return removeBucketImage(ASSISTANT_IMAGES_BUCKET, path);
}

/**
 * Loads one stored image's bytes with the GM's own token and returns an
 * object URL for it: the access rules answer, never the browser. The object
 * URL holds the bytes until revoked -- the caller owns that (see the
 * conversation thread's thumbnails).
 */
export function getAssistantImageUrl(path: string): Promise<string> {
  return getBucketImageUrl(
    ASSISTANT_IMAGES_BUCKET,
    path,
    "Failed to load assistant image."
  );
}
