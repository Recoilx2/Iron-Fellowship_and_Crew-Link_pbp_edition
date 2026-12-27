/** Lowercase MIME type or extension entries from an accept attribute. */
function acceptEntries(accept: string): string[] {
  return accept
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

/** Whether a file matches the accept attribute, as the browser's picker would. */
export function fileMatchesAccept(file: File, accept: string): boolean {
  const fileType = (file.type || "").toLowerCase();
  const fileName = file.name.toLowerCase();
  return acceptEntries(accept).some((entry) => {
    if (entry.startsWith(".")) {
      return fileName.endsWith(entry);
    }
    if (entry.endsWith("/*")) {
      return fileType.startsWith(entry.slice(0, -1));
    }
    return fileType === entry;
  });
}

/** A short display name for a refused file's type: "PDF", "text file", "PNG". */
export function fileTypeDisplayName(file: File): string {
  const mimeNames: Record<string, string> = {
    "application/pdf": "PDF",
    "text/plain": "text file",
    "text/markdown": "Markdown file",
    "image/png": "PNG",
    "image/jpeg": "JPEG",
    "image/webp": "WebP",
    "image/gif": "GIF",
    "image/svg+xml": "SVG",
    "application/zip": "zip",
    "application/json": "JSON",
  };
  const fromMime = mimeNames[(file.type || "").toLowerCase()];
  if (fromMime) return fromMime;
  const extension = file.name.split(".").pop();
  if (extension && extension !== file.name) return extension.toUpperCase();
  return "file";
}

/**
 * A file's size in megabytes for a refusal reason, as plain words:
 * "14" for 14 MB, "14.5" for 14.5 MB -- "That picture is 14 MB", not
 * "14.0 MB".
 */
export function fileSizeMB(sizeBytes: number): string {
  const rounded = (sizeBytes / (1024 * 1024)).toFixed(1);
  return rounded.endsWith(".0") ? rounded.slice(0, -2) : rounded;
}
