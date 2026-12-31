import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";

/**
 * One world picture record as a save carries it (#814): the stored
 * field names the database function `save_world_picture` writes,
 * under the caller-chosen `id`, so saving again with the same id
 * updates the one record's caption, tags and kind -- never its
 * file, preview, digest or hidden flag (Reveal and Hide own
 * visibility; a new record starts hidden).
 */
export interface WorldPictureSave {
  id: string;
  storageName: string;
  previewName?: string | null;
  digest: string;
  originalFileName?: string;
  packagePath?: string;
  mimeType?: string;
  sizeBytes?: number;
  width?: number | null;
  height?: number | null;
  caption?: string;
  tags?: string[];
  kind?: "map" | "portrait" | "handout" | "lore" | "scene" | "other";
  sharedWithPlayers?: boolean;
}

/**
 * Saves one world picture (#814): the owner-run database function
 * `save_world_picture` checks the caller is one of the world's GMs
 * and that every file sits in the world's own folder or its own
 * adventure's folder, then inserts the record (hidden) or updates
 * its caption, tags and kind -- all in one transaction, so a
 * refusal writes nothing and a repeat save makes no copy. The
 * rejection carries the database error so the caller can show its
 * message.
 */
export const saveWorldPicture = createApiFunction<
  { worldId: string; picture: WorldPictureSave },
  { pictureId: string }
>(async (params) => {
  const picture = params.picture;
  const { data, error } = await getSupabaseClient().rpc("save_world_picture", {
    p_world_id: params.worldId,
    p_picture: {
      id: picture.id,
      storage_name: picture.storageName,
      ...(picture.previewName === undefined
        ? {}
        : { preview_name: picture.previewName }),
      digest: picture.digest,
      original_file_name: picture.originalFileName,
      package_path: picture.packagePath,
      mime_type: picture.mimeType,
      size_bytes: picture.sizeBytes,
      width: picture.width ?? null,
      height: picture.height ?? null,
      caption: picture.caption,
      tags: picture.tags,
      kind: picture.kind,
      ...(picture.sharedWithPlayers === undefined
        ? {}
        : { shared_with_players: picture.sharedWithPlayers }),
    },
  });
  if (error) {
    throw error;
  }
  if (typeof data !== "string" || data === "") {
    throw new Error("The world picture was saved but no saved picture was returned.");
  }
  return { pictureId: data };
}, "Failed to save the world picture.");
