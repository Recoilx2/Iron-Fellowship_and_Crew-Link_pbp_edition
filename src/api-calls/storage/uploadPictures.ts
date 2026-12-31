import {
  canShrinkInThisEnvironment,
  computeShrunkDimensions,
  drawImageAsBlob,
  MAX_MAP_BACKGROUND_DIMENSION,
} from "api-calls/storage/shrinkImage";
import { getSupabaseClient } from "config/supabase.config";

/**
 * The one picture upload path (#815): package import, the library's
 * folder drop and the campaign's Pictures tab all send pictures through
 * here. Each picture is checked by its content (never its name), shrunk
 * in the browser to 4,096 px on its long side when larger and refused
 * when still over 10 MB, given a SHA-256 digest name and an about 320 px
 * JPEG preview, and uploaded four at a time under the signed-in user's
 * own session (ADR 0003). The bucket and folder come from the caller.
 * A file the bucket says already exists counts as done: the bucket
 * refuses overwrites, and that refusal means the file is there.
 */

export type PictureMimeType =
  | "image/png"
  | "image/jpeg"
  | "image/webp"
  | "image/gif";

/** What the caller records about one uploaded picture. */
export interface PictureFileFacts {
  storageName: string;
  previewName: string;
  digest: string;
  type: PictureMimeType;
  size: number;
  width: number;
  height: number;
  originalName: string;
  path: string;
}

export interface PictureUploadFailure {
  path: string;
  reason: string;
}

export interface PictureUploadProgress {
  done: number;
  total: number;
  failures: number;
}

export interface UploadPicturesOptions {
  bucket: string;
  folder: string;
  files: readonly { file: File; path: string }[];
  onProgress?: (progress: PictureUploadProgress) => void;
}

export interface UploadPicturesResult {
  uploaded: PictureFileFacts[];
  failed: PictureUploadFailure[];
}

export const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
export const PREVIEW_MAX_DIMENSION = 320;
export const PICTURE_UPLOAD_CONCURRENCY = 4;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

const EXTENSION_BY_TYPE: Record<PictureMimeType, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** The picture type a byte string's first bytes declare, or null. */
export function detectPictureType(bytes: Uint8Array): PictureMimeType | null {
  if (
    bytes.length >= PNG_SIGNATURE.length &&
    PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)
  ) {
    return "image/png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 && // G
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x38 && // 8
    (bytes[4] === 0x37 || bytes[4] === 0x39) && // 7 or 9
    bytes[5] === 0x61 // a
  ) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return "image/webp";
  }
  return null;
}

/** SHA-256 of the given bytes as lowercase hex, via `crypto.subtle`. */
export async function sha256HexDigest(
  data: Uint8Array | ArrayBuffer
): Promise<string> {
  const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new Uint8Array(data);
  const digest = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function isSvgBytes(bytes: Uint8Array): boolean {
  const text = new TextDecoder()
    .decode(bytes.slice(0, 4096))
    .replace(/^\uFEFF/, "")
    .trimStart()
    .toLowerCase();
  return text.startsWith("<svg") || (text.startsWith("<?xml") && text.includes("<svg"));
}

function namedFailure(path: string, message: string): Error {
  return new Error(`${path}: ${message}`);
}

function storageErrorMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === "string" && message) {
      return message;
    }
  }
  return "upload failed";
}

function isAlreadyExistsError(error: unknown): boolean {
  if (!error || typeof error !== "object") {
    return false;
  }
  const candidate = error as { message?: unknown; status?: unknown };
  if (candidate.status === 409) {
    return true;
  }
  return (
    typeof candidate.message === "string" &&
    /already exists/i.test(candidate.message)
  );
}

async function processPicture(
  bucket: string,
  folder: string,
  file: File,
  path: string
): Promise<PictureFileFacts> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (isSvgBytes(bytes)) {
    throw namedFailure(
      path,
      "SVG pictures aren't accepted; use PNG, JPEG, WebP or GIF."
    );
  }
  const detectedType = detectPictureType(bytes);
  if (!detectedType) {
    throw namedFailure(
      path,
      "unsupported picture type; use PNG, JPEG, WebP or GIF."
    );
  }
  if (!canShrinkInThisEnvironment()) {
    throw namedFailure(path, "could not be read as a picture.");
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(new Blob([bytes], { type: detectedType }));
  } catch {
    throw namedFailure(path, "could not be read as a picture.");
  }

  try {
    const target = computeShrunkDimensions(
      bitmap.width,
      bitmap.height,
      MAX_MAP_BACKGROUND_DIMENSION
    );
    const needsRedraw =
      target.width !== bitmap.width ||
      target.height !== bitmap.height ||
      bytes.length > MAX_PICTURE_BYTES;

    let finalBytes = bytes;
    let finalType: PictureMimeType = detectedType;
    let finalWidth = bitmap.width;
    let finalHeight = bitmap.height;
    let mainBlob: Blob = new Blob([bytes], { type: detectedType });

    if (needsRedraw) {
      const encodeType: PictureMimeType =
        detectedType === "image/gif" ? "image/png" : detectedType;
      const redrawn = await drawImageAsBlob(
        bitmap,
        target.width,
        target.height,
        encodeType
      );
      if (!redrawn) {
        throw namedFailure(path, "could not be read as a picture.");
      }
      mainBlob = redrawn;
      finalBytes = new Uint8Array(await redrawn.arrayBuffer());
      finalType =
        redrawn.type === "image/jpeg" ||
        redrawn.type === "image/webp" ||
        redrawn.type === "image/gif" ||
        redrawn.type === "image/png"
          ? redrawn.type
          : encodeType;
      finalWidth = target.width;
      finalHeight = target.height;
    }

    if (finalBytes.length > MAX_PICTURE_BYTES) {
      throw namedFailure(path, "still over 10 MB after shrinking.");
    }

    const previewSize = computeShrunkDimensions(
      bitmap.width,
      bitmap.height,
      PREVIEW_MAX_DIMENSION
    );
    const previewBlob = await drawImageAsBlob(
      bitmap,
      previewSize.width,
      previewSize.height,
      "image/jpeg"
    );
    if (!previewBlob) {
      throw namedFailure(path, "could not be read as a picture.");
    }

    const digest = await sha256HexDigest(finalBytes);
    const storageName = `${digest}.${EXTENSION_BY_TYPE[finalType]}`;
    const previewName = `${digest}-preview.jpg`;
    const folderPrefix = folder.replace(/\/+$/, "");
    const storagePath = folderPrefix ? `${folderPrefix}/${storageName}` : storageName;
    const previewPath = folderPrefix ? `${folderPrefix}/${previewName}` : previewName;

    const client = getSupabaseClient();
    const uploadsToTry: { uploadPath: string; blob: Blob }[] = [
      { uploadPath: storagePath, blob: mainBlob },
      { uploadPath: previewPath, blob: previewBlob },
    ];
    for (const { uploadPath, blob } of uploadsToTry) {
      const { error } = await client.storage
        .from(bucket)
        .upload(uploadPath, blob, {
          upsert: false,
          contentType: blob.type || undefined,
        });
      if (error && !isAlreadyExistsError(error)) {
        throw namedFailure(path, storageErrorMessage(error));
      }
    }

    return {
      storageName,
      previewName,
      digest,
      type: finalType,
      size: finalBytes.length,
      width: finalWidth,
      height: finalHeight,
      originalName: file.name,
      path,
    };
  } finally {
    bitmap.close?.();
  }
}

/**
 * Checks, shrinks, digests, previews and uploads every picture, four at
 * a time, reporting progress after each one settles. Failures come back
 * named with their reasons so the caller can offer a retry of just
 * those; results keep the caller's file order.
 */
export async function uploadPictures(
  options: UploadPicturesOptions
): Promise<UploadPicturesResult> {
  const { bucket, folder, files, onProgress } = options;
  const total = files.length;
  const results: Array<PictureFileFacts | PictureUploadFailure | undefined> =
    new Array(total);
  let nextIndex = 0;
  let done = 0;
  let failureCount = 0;

  async function worker(): Promise<void> {
    for (;;) {
      const index = nextIndex;
      nextIndex += 1;
      if (index >= total) {
        return;
      }
      const entry = files[index];
      try {
        results[index] = await processPicture(
          bucket,
          folder,
          entry.file,
          entry.path
        );
        done += 1;
      } catch (error) {
        const message =
          error instanceof Error ? error.message : "upload failed";
        results[index] = {
          path: entry.path,
          reason: message.startsWith(`${entry.path}:`)
            ? message
            : `${entry.path}: ${message}`,
        };
        failureCount += 1;
      }
      onProgress?.({ done, total, failures: failureCount });
    }
  }

  const workerCount = Math.min(PICTURE_UPLOAD_CONCURRENCY, total);
  await Promise.all(
    Array.from({ length: workerCount }, () => worker())
  );

  const uploaded: PictureFileFacts[] = [];
  const failures: PictureUploadFailure[] = [];
  for (const result of results) {
    if (!result) {
      continue;
    }
    if ("digest" in result) {
      uploaded.push(result);
    } else {
      failures.push(result);
    }
  }
  return { uploaded, failed: failures };
}
