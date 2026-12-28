import { getSupabaseClient } from "config/supabase.config";
import {
  MAX_CHAT_IMAGE_BYTES,
  MAX_CHAT_IMAGE_LABEL,
  validateChatImageFile,
} from "api-calls/chat/chatImageLimits";
import { shrinkImageFile } from "api-calls/storage/shrinkImage";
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
 * message. The cap and accepted types are the chat image limits, so the
 * browser and the bucket refuse the same files; large images are shrunk in
 * the browser first, except GIFs, which go up untouched so animations
 * survive.
 */

// The bucket's name is the wire protocol's (#414): the server reads these
// images back from exactly this bucket, so it is named once, there.
export { ASSISTANT_IMAGES_BUCKET };

/**
 * Images reload on this cadence (minutes): the bytes are fetched with the
 * GM's own token, so an image stops showing once they no longer own the
 * conversation.
 */
export const ASSISTANT_IMAGE_RELOAD_SECONDS = 10 * 60;

export function assistantImageFilePath(
  uid: string,
  conversationId: string,
  filename: string
): string {
  return `${uid}/${conversationId}/${filename}`;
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
export async function uploadAssistantImage(
  uid: string,
  conversationId: string,
  file: File
): Promise<string> {
  const refusal = validateAssistantImageFile(file);
  if (refusal) {
    throw new Error(refusal);
  }
  const shrunk = file.type === "image/gif" ? file : await shrinkImageFile(file);
  if (shrunk.size > MAX_CHAT_IMAGE_BYTES) {
    throw new Error(
      `Image is too large. The maximum size is ${MAX_CHAT_IMAGE_LABEL}.`
    );
  }
  const path = assistantImageFilePath(uid, conversationId, shrunk.name);
  const { error } = await getSupabaseClient()
    .storage.from(ASSISTANT_IMAGES_BUCKET)
    .upload(path, shrunk, { upsert: true, contentType: shrunk.type });
  if (error) {
    throw error;
  }
  return path;
}

/** Discards an image the GM removed before sending, or a whole message's. */
export async function removeAssistantImage(path: string): Promise<void> {
  const { error } = await getSupabaseClient()
    .storage.from(ASSISTANT_IMAGES_BUCKET)
    .remove([path]);
  if (error) {
    throw error;
  }
}

/**
 * Loads one stored image's bytes with the GM's own token and returns an
 * object URL for it: the access rules answer, never the browser. The object
 * URL holds the bytes until revoked -- the caller owns that (see the
 * conversation thread's thumbnails).
 */
export async function getAssistantImageUrl(path: string): Promise<string> {
  const { data, error } = await getSupabaseClient()
    .storage.from(ASSISTANT_IMAGES_BUCKET)
    .download(path);
  if (error || !data) {
    throw error ?? new Error("Failed to load assistant image.");
  }
  return URL.createObjectURL(data);
}
