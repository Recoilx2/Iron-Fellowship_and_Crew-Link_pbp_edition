import { getSupabaseClient } from "config/supabase.config";
import { PLAYSET_IMAGES_BUCKET } from "api-calls/playsets/playsetImages";
import { WORLD_IMAGES_BUCKET } from "api-calls/world/worldImageStorage";
import {
  completePlaysetImageCopy,
  PlaysetImageCopy,
} from "api-calls/playsets/startFromPlayset";
import { logError } from "functions/errorReference";

export interface CopyPlaysetStartImagesResult {
  /** The copies that did not land in this attempt, for the caller's retry. */
  failedCopies: PlaysetImageCopy[];
  /** True only when every copy landed and the start's completion is recorded. */
  completed: boolean;
}

/**
 * Copies a playset start's images into the new world (#373): each
 * `{sourcePath, targetPath}` pair from `startFromPlayset` (#486) is
 * downloaded from `playset-images` and uploaded to its target in
 * `world-images`, with the starting GM's own rights throughout — the
 * read comes through the start's read grant, the write through their
 * ownership of the new world. A copy that fails (download or upload)
 * is reported in `failedCopies` and the rest still run, so the caller
 * can retry only those. Completion is recorded with
 * `completePlaysetImageCopy` only once every copy in the attempt has
 * landed; a retry of the failed copies therefore finishes the start.
 * When the copies all land but recording completion fails, the result
 * is `failedCopies: []` with `completed: false`, and retrying with no
 * copies records the completion on its own.
 */
export async function copyPlaysetStartImages(params: {
  playsetStartId: string;
  imageCopies: PlaysetImageCopy[];
}): Promise<CopyPlaysetStartImagesResult> {
  const client = getSupabaseClient();
  const failedCopies: PlaysetImageCopy[] = [];
  for (const copy of params.imageCopies) {
    try {
      const { data, error } = await client.storage
        .from(PLAYSET_IMAGES_BUCKET)
        .download(copy.sourcePath);
      if (error || !data) {
        throw error ?? new Error("Failed to download a playset image.");
      }
      const { error: uploadError } = await client.storage
        .from(WORLD_IMAGES_BUCKET)
        .upload(copy.targetPath, data, {
          upsert: true,
          contentType: data.type || undefined,
        });
      if (uploadError) {
        throw uploadError;
      }
    } catch (e) {
      logError("copyPlaysetStartImages", e);
      failedCopies.push(copy);
    }
  }
  if (failedCopies.length > 0) {
    return { failedCopies, completed: false };
  }
  try {
    await completePlaysetImageCopy({
      playsetStartId: params.playsetStartId,
    });
  } catch (e) {
    logError("copyPlaysetStartImages", e);
    return { failedCopies, completed: false };
  }
  return { failedCopies, completed: true };
}
