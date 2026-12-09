/**
 * Client-side image limits. 10 MB matches the storage server's own file size
 * limit (FILE_SIZE_LIMIT 10485760), so the browser and the server refuse the
 * same files. Homebrew images live in their own bucket, capped at 5 MB.
 */
export const MAX_FILE_SIZE = 10 * 1024 * 1024;
export const MAX_FILE_SIZE_LABEL = "10 MB";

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

/** The refusal message for a homebrew image over its bucket's 5 MB cap. */
export function homebrewImageSizeError(size: number): string | null {
  return imageSizeError(
    size,
    MAX_HOMEBREW_IMAGE_SIZE,
    MAX_HOMEBREW_IMAGE_LABEL
  );
}
