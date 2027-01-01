import { createApiFunction } from "api-calls/createApiFunction";
import { getSupabaseClient } from "config/supabase.config";
import { isRecord } from "functions/isRecord";
import {
  handoutKindDefinition,
  type PlaysetHandoutInput,
  type PlaysetHandoutTableRow,
} from "./adventureKinds/handoutKind";
import { pictureKindDefinition } from "./adventureKinds/pictureKind";

/**
 * The adventure page's handout calls (#841), built on the handout
 * kind definition (#822): its table, columns, row reader and input
 * mapper live there, so this module names no handout column of its
 * own. Handouts are the adventure creator's alone (row-level
 * security), so anyone else reads none and writes nothing; a failed
 * read rejects, so a caller never mistakes a failure for an adventure
 * with no handouts.
 *
 * A handout's picture is only ever read for its preview file, so this
 * module asks for those three columns rather than the picture kind's
 * whole column list: that list names `updated_at`, which
 * `playset_pictures` does not have (found here, #841, filed as a
 * ticket), and its row reader refuses the row for it.
 */
const PICTURE_PREVIEW_COLUMNS = "id,storage_name,preview_name";

/** One handout of an adventure, with the preview its picture shows. */
export interface PlaysetHandoutView {
  handout: PlaysetHandoutTableRow;
  /**
   * The stored file's path for the handout's picture preview, when it
   * shows a library picture. The section resolves it to a URL with
   * the reader's own token, as the item images are resolved.
   */
  picturePreviewPath?: string;
}

/**
 * Every handout of one adventure, in story order, each with the
 * stored path of its picture's preview where it has a picture. A row
 * that is not shaped like a handout is dropped rather than handed on,
 * and a picture whose record is gone or unreadable simply leaves the
 * preview absent -- the handout and its text still list.
 */
export async function listPlaysetHandouts(params: {
  playsetId: string;
}): Promise<PlaysetHandoutView[]> {
  const client = getSupabaseClient();
  const handoutsRead = await client
    .from(handoutKindDefinition.table)
    .select(handoutKindDefinition.columns)
    .eq("playset_id", params.playsetId)
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });
  if (handoutsRead.error) {
    throw new Error(
      `${handoutKindDefinition.table} request failed: ${handoutsRead.error.message}`
    );
  }
  const handouts = (handoutsRead.data ?? [])
    .map(handoutKindDefinition.readRow)
    .filter(
      (row): row is PlaysetHandoutTableRow => row !== undefined
    );

  const pictureIds = [
    ...new Set(
      handouts
        .map((handout) => handout.picture_id)
        .filter((id): id is string => typeof id === "string")
    ),
  ];
  const previewPathByPictureId = new Map<string, string>();
  if (pictureIds.length > 0) {
    const picturesRead = await client
      .from(pictureKindDefinition.table)
      .select(PICTURE_PREVIEW_COLUMNS)
      .in("id", pictureIds);
    if (picturesRead.error) {
      throw new Error(
        `${pictureKindDefinition.table} request failed: ${picturesRead.error.message}`
      );
    }
    for (const value of picturesRead.data ?? []) {
      if (!isRecord(value)) {
        continue;
      }
      const { id, preview_name, storage_name } = value;
      if (typeof id !== "string" || typeof storage_name !== "string") {
        continue;
      }
      const path =
        typeof preview_name === "string" && preview_name !== ""
          ? preview_name
          : storage_name;
      if (path) {
        previewPathByPictureId.set(id, path);
      }
    }
  }

  return handouts.map((handout) => {
    const previewPath = handout.picture_id
      ? previewPathByPictureId.get(handout.picture_id)
      : undefined;
    return previewPath
      ? { handout, picturePreviewPath: previewPath }
      : { handout };
  });
}

/**
 * Saves one handout under the id the form picked when it opened
 * (#841): the same id updates that handout instead of adding a copy,
 * so a retry after a lost reply leaves one row. The fields given are
 * the handout's title, text and sharing flag; the stored picture, the
 * story order and the timestamps stay as they are. The write is the
 * creator's alone, and the row must hold text or a picture (the
 * table's own check refuses neither) -- a refusal writes nothing.
 */
export const savePlaysetHandout = createApiFunction<
  {
    playsetId: string;
    /** The id the form chose when it opened; a repeat updates. */
    handoutId: string;
    input: PlaysetHandoutInput;
  },
  PlaysetHandoutTableRow
>(async (params) => {
  const columns = handoutKindDefinition.inputToColumns(params.input);
  const { data, error } = await getSupabaseClient()
    .from(handoutKindDefinition.table)
    .upsert(
      {
        id: params.handoutId,
        playset_id: params.playsetId,
        ...columns,
      },
      { onConflict: "id" }
    )
    .select(handoutKindDefinition.columns)
    .single();
  if (error) {
    throw error;
  }
  const row = handoutKindDefinition.readRow(data);
  if (!row) {
    throw new Error(handoutKindDefinition.updateFailure);
  }
  return row;
}, "Failed to save the handout.");

/**
 * Deletes one handout of an adventure. Only the creator's rule
 * matches a row, so anyone else's delete removes nothing and the
 * not-found message says so rather than pretending it landed.
 */
export const deletePlaysetHandout = createApiFunction<
  { playsetId: string; handoutId: string },
  void
>(async (params) => {
  const { data, error } = await getSupabaseClient()
    .from(handoutKindDefinition.table)
    .delete()
    .eq("id", params.handoutId)
    .eq("playset_id", params.playsetId)
    .select("id");
  if (error) {
    throw error;
  }
  if (!data || data.length === 0) {
    throw new Error(handoutKindDefinition.notFoundMessage);
  }
}, handoutKindDefinition.deleteFailure);
