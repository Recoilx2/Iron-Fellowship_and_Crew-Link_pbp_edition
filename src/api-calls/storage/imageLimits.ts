/**
 * Client-side image limits. The cap comes from the VITE_CHAT_IMAGE_MAX_MB
 * deployment setting (default 10 MB) -- the same setting bin/gen-env.py
 * derives the storage server's own file size limit (FILE_SIZE_LIMIT) from.
 * Chat images reuse these constants (see chatImageLimits.ts), so the browser
 * and the server refuse the same files on any deployment. Homebrew images
 * live in their own bucket, capped at 5 MB.
 */
const DEFAULT_MAX_FILE_SIZE_MB = 10;

/** The deployment's per-image cap in megabytes: a positive integer, or the default when the setting is missing or broken. */
function configuredMaxMb(): number {
  const raw = import.meta.env.VITE_CHAT_IMAGE_MAX_MB as string | undefined;
  // The deployment start checks reject anything but a positive integer
  // (supabase/site/check-image-cap.sh), so a numeric prefix like "5abc"
  // or "5.9" is broken here too, not a 5 MB cap.
  if (!raw || !/^[1-9]\d*$/.test(raw)) {
    return DEFAULT_MAX_FILE_SIZE_MB;
  }
  return Number.parseInt(raw, 10);
}

export const MAX_FILE_SIZE_MB = configuredMaxMb();
export const MAX_FILE_SIZE = MAX_FILE_SIZE_MB * 1024 * 1024;
export const MAX_FILE_SIZE_LABEL = `${MAX_FILE_SIZE_MB} MB`;

export const MAX_HOMEBREW_IMAGE_SIZE = 5 * 1024 * 1024;
export const MAX_HOMEBREW_IMAGE_LABEL = "5 MB";

/**
 * The refusal message for an image over the limit, or null when it fits.
 * Upload paths throw this; pickers show it.
 */
export function imageSizeError(
  size: number,
  maxBytes: number = MAX_FILE_SIZE,
  label: string = MAX_FILE_SIZE_LABEL
): string | null {
  if (size <= maxBytes) {
    return null;
  }
  return `Image must be smaller than ${label} in size.`;
}

/**
 * The refusal to show when an upload failed because the shrunk image is
 * still over the limit, or null for any other failure. Upload paths throw
 * the `imageSizeError` text as an Error (see `uploadWorldImageFile`);
 * pickers show that message instead of swallowing the rejection. Other
 * failures keep their existing generic handling.
 */
export function imageSizeRefusalMessage(error: unknown): string | null {
  if (!(error instanceof Error)) {
    return null;
  }
  return error.message.startsWith("Image must be smaller than ") &&
    error.message.endsWith(" in size.")
    ? error.message
    : null;
}

/**
 * Shows an upload failure's size refusal, if it is one, through the
 * caller's error reporter (the snackbar in the pickers); any other
 * failure is left to the caller's existing generic handling. The one
 * handler every image picker calls from its upload's catch block (#985).
 */
export function showImageSizeRefusal(
  showError: (message: string) => void,
  error: unknown
): void {
  const refusal = imageSizeRefusalMessage(error);
  if (refusal) {
    showError(refusal);
  }
}

/** The refusal message for a homebrew image over its bucket's 5 MB cap. */
export function homebrewImageSizeError(size: number): string | null {
  return imageSizeError(
    size,
    MAX_HOMEBREW_IMAGE_SIZE,
    MAX_HOMEBREW_IMAGE_LABEL
  );
}
