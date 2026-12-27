/**
 * Selection rules for chat image attachments (spec #9, tickets #28 and
 * #118): PNG, JPEG, GIF and WebP, capped before the browser shrinks them.
 * The cap comes from the VITE_CHAT_IMAGE_MAX_MB deployment setting
 * (default 10 MB) -- the same setting the chat-images bucket reads for its
 * file_size_limit (see supabase/.env.example and the
 * *_chat_image_access.sql migration) -- so the browser and the server
 * refuse the same files. The bucket backstops the cap and the allowed
 * types on the server; this only stops files no browser should be asked
 * to decode.
 */
import {
  MAX_FILE_SIZE,
  MAX_FILE_SIZE_LABEL,
  MAX_FILE_SIZE_MB,
} from "api-calls/storage/imageLimits";

export const ACCEPTED_CHAT_IMAGE_TYPES: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
]);

// The cap itself is read once, in storage/imageLimits.ts, from the same
// VITE_CHAT_IMAGE_MAX_MB deployment setting; chat and storage uploads share
// it so their limits cannot drift apart.
export const MAX_CHAT_IMAGE_MB = MAX_FILE_SIZE_MB;
export const MAX_CHAT_IMAGE_BYTES = MAX_FILE_SIZE;
export const MAX_CHAT_IMAGE_LABEL = MAX_FILE_SIZE_LABEL;

/**
 * Refuses files outside the accepted types or over the pre-shrink cap, with
 * the message the composer shows; returns null when the file may attach.
 */
export function validateChatImageFile(file: File): string | null {
  if (!ACCEPTED_CHAT_IMAGE_TYPES.has(file.type)) {
    return "Images must be PNG, JPEG, GIF or WebP.";
  }
  if (file.size > MAX_CHAT_IMAGE_BYTES) {
    return `Image is too large. The maximum size is ${MAX_CHAT_IMAGE_LABEL}.`;
  }
  return null;
}
