import { createApiFunction } from "api-calls/createApiFunction";
import { getStoredImageUrl } from "api-calls/storage/storedImageStorage";
import { getSupabaseClient } from "config/supabase.config";
import { logError, shownReference } from "functions/errorReference";
import {
  PLAYSET_HANDOUTS_TABLE,
  type PlaysetHandoutTableRow,
} from "./adventureKinds/handoutKind";
import {
  PLAYSET_PICTURE_COLUMNS,
  PLAYSET_PICTURES_TABLE,
  readPlaysetPictureRow,
  playsetPictureInputToColumns,
  type PictureKind,
  type PlaysetPictureTableRow,
} from "./adventureKinds/pictureKind";

/**
 * The adventure's picture library (#843, spec #708): its records
 * listed, searched and filtered, its files loaded with the viewer's
 * own token, one record saved from the picture form and one deleted
 * with its stored file. The grid and the form are shared with the
 * campaign's Pictures tab later; only this module's side is the
 * adventure's, whose rows are its creator's alone (the database's
 * row rules answer for everyone else).
 *
 * Search goes through the records' generated full-text column, one
 * prefix term per word joined with AND ("harb" finds "Saltmere
 * harbour"), which is the raw tsquery form the plain and websearch
 * filters do not honour.
 *
 * Bytes are read from the private `picture-library` bucket with the
 * caller's own token (ADR 0003: no signed URLs), so the bucket's
 * rules answer: the adventure's creator, a GM of a world started from
 * it, or a campaign member through a revealed record.
 */

export const PICTURE_LIBRARY_BUCKET = "picture-library";

/** The kind filter's values: every chip the grid shows, All first. */
export type PictureKindFilter = "all" | PictureKind;

/** The kind chips, in the order the grid shows them. */
export const PICTURE_KIND_CHIPS: ReadonlyArray<{
  value: PictureKindFilter;
  label: string;
}> = [
  { value: "all", label: "All" },
  { value: "map", label: "Map" },
  { value: "portrait", label: "Portrait" },
  { value: "handout", label: "Handout" },
  { value: "lore", label: "Lore" },
  { value: "scene", label: "Scene" },
  { value: "other", label: "Other" },
];

/**
 * The search's tsquery for what was typed: each word a prefix term,
 * in lower case with punctuation dropped (the column's words), joined
 * with AND. Nothing typed (or nothing word-shaped) is no filter.
 */
export function pictureSearchQuery(search: string): string | undefined {
  const words = search
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0);
  if (words.length === 0) {
    return undefined;
  }
  return words.map((word) => `${word}:*`).join(" & ");
}

/**
 * Every picture of the adventure, newest first, that matches the
 * search and the kind chip. A failed read rejects: callers must not
 * mistake a failure for an empty library.
 */
export async function listPlaysetPictures(params: {
  playsetId: string;
  search?: string;
  kind?: PictureKindFilter;
}): Promise<PlaysetPictureTableRow[]> {
  const query = getSupabaseClient()
    .from(PLAYSET_PICTURES_TABLE)
    .select(PLAYSET_PICTURE_COLUMNS)
    .eq("playset_id", params.playsetId);
  const search = params.search ? pictureSearchQuery(params.search) : undefined;
  const filtered = search
    ? query.filter("search_vector", "fts", search)
    : query;
  const byKind =
    params.kind && params.kind !== "all"
      ? filtered.eq("kind", params.kind)
      : filtered;
  const { data, error } = await byKind.order("created_at", {
    ascending: false,
  });
  if (error) {
    throw new Error(`${PLAYSET_PICTURES_TABLE} request failed: ${error.message}`);
  }
  return (data ?? [])
    .map(readPlaysetPictureRow)
    .filter((row): row is PlaysetPictureTableRow => row !== undefined);
}

/** How many pictures the adventure's library holds, whatever the search shows. */
export async function countPlaysetPictures(params: {
  playsetId: string;
}): Promise<number> {
  const { count, error } = await getSupabaseClient()
    .from(PLAYSET_PICTURES_TABLE)
    .select("id", { count: "exact", head: true })
    .eq("playset_id", params.playsetId);
  if (error) {
    throw new Error(`${PLAYSET_PICTURES_TABLE} request failed: ${error.message}`);
  }
  return count ?? 0;
}

/**
 * Loads one picture's full file with the viewer's own token and
 * returns an object URL for it; the caller owns revoking it. Only the
 * form loads the full file.
 */
export async function loadPictureFile(
  picture: PlaysetPictureTableRow
): Promise<string> {
  return getStoredImageUrl(
    PICTURE_LIBRARY_BUCKET,
    picture.storage_name,
    "Failed to load the picture."
  );
}

/**
 * Loads one picture's small preview the same way, for the grid; a
 * picture with no preview shows its full file, which the bucket
 * serves to the same people.
 */
export async function loadPicturePreview(
  picture: PlaysetPictureTableRow
): Promise<string> {
  if (!picture.preview_name) {
    return loadPictureFile(picture);
  }
  return getStoredImageUrl(
    PICTURE_LIBRARY_BUCKET,
    picture.preview_name,
    "Failed to load the picture's preview."
  );
}

/**
 * Saves the editable facts of one picture, sending only the fields
 * given. `revealed` is the form's "Revealed when a campaign starts":
 * true stores the shared flag that shows it to players at start.
 */
export const updatePlaysetPicture = createApiFunction<
  {
    pictureId: string;
    caption?: string;
    tags?: string[];
    kind?: PictureKind;
    revealed?: boolean;
  },
  PlaysetPictureTableRow
>(async (params) => {
  const { pictureId, revealed, ...fields } = params;
  const columns = playsetPictureInputToColumns({
    ...fields,
    ...(revealed === undefined ? {} : { sharedWithPlayers: revealed }),
  });
  if (Object.keys(columns).length === 0) {
    throw new Error("Nothing to update on the picture.");
  }
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_PICTURES_TABLE)
    .update(columns)
    .eq("id", pictureId)
    .select(PLAYSET_PICTURE_COLUMNS)
    .single();
  if (error) {
    throw error;
  }
  const row = readPlaysetPictureRow(data);
  if (!row) {
    throw new Error("Failed to update picture.");
  }
  return row;
}, "Failed to update picture.");

/**
 * A handout that holds nothing but this picture: deleting the picture
 * would leave it with nothing to show, so the database refuses. Its
 * title is what the refusal names.
 */
async function handoutHoldingOnlyPicture(
  pictureId: string
): Promise<string | undefined> {
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_HANDOUTS_TABLE)
    .select("title, text")
    .eq("picture_id", pictureId);
  if (error) {
    throw error;
  }
  const rows = (data ?? []) as Array<
    Pick<PlaysetHandoutTableRow, "title" | "text">
  >;
  return rows.find(
    (row) => typeof row.text === "string" && row.text.trim().length === 0
  )?.title;
}

/** A refusal a reader can act on: the picture is all a handout holds. */
export class PictureIsAllHandoutHolds extends Error {
  constructor(readonly handoutTitle: string) {
    super(
      `This picture is all the handout "${handoutTitle}" holds, so it can't be deleted.`
    );
    this.name = "PictureIsAllHandoutHolds";
  }
}

/** Deletes one picture's record, rejecting when it matched no row. */
const deletePictureRecord = createApiFunction<{ pictureId: string }, void>(
  async ({ pictureId }) => {
    const { data, error } = await getSupabaseClient()
      .from(PLAYSET_PICTURES_TABLE)
      .delete()
      .eq("id", pictureId)
      .select("id");
    if (error) {
      throw error;
    }
    if (!data || data.length === 0) {
      throw new Error("Picture not found.");
    }
  },
  "Failed to delete picture."
);

/**
 * Deletes one picture: the record first, then its stored file and
 * preview, which the bucket allows only while no started world's
 * record names them. A file that cannot be removed leaves an unnamed
 * file the bucket's rules allow deleting later, so it is logged and
 * the delete stands (the record is gone, which is what the reader
 * asked for). A picture that is all a handout holds is refused by the
 * database; that refusal is answered with the handout's name, and
 * nothing is deleted.
 */
export async function deletePlaysetPicture(params: {
  picture: PlaysetPictureTableRow;
}): Promise<void> {
  const { picture } = params;
  let handoutTitle: string | undefined;
  try {
    handoutTitle = await handoutHoldingOnlyPicture(picture.id);
  } catch (e) {
    throw new Error(`Failed to delete picture. (ref: ${shownReference(e)})`);
  }
  if (handoutTitle !== undefined) {
    throw new PictureIsAllHandoutHolds(handoutTitle);
  }

  await deletePictureRecord({ pictureId: picture.id });

  const paths = [
    picture.storage_name,
    ...(picture.preview_name ? [picture.preview_name] : []),
  ];
  if (paths.length === 0) {
    return;
  }
  try {
    const { data, error } = await getSupabaseClient()
      .storage.from(PICTURE_LIBRARY_BUCKET)
      .remove(paths);
    if (error) {
      throw error;
    }
    void data;
  } catch (e) {
    logError("deletePlaysetPicture", e);
  }
}

/** What the picture form edits, in the reader's words. */
export interface PictureFormValues {
  caption: string;
  tags: string[];
  kind: PictureKind;
  /** "Revealed when a campaign starts". */
  revealed: boolean;
}

/** What one side's picture form does with its values. */
export interface PictureFormAdapter {
  save: (values: PictureFormValues) => Promise<void>;
  /** Asks its own question first, then deletes; absent leaves no Delete. */
  remove?: () => Promise<void>;
}

/**
 * The adventure's adapter for the picture form (#843): the form's
 * values written onto the picture's record, which the database
 * allows the adventure's creator alone, and the delete that takes the
 * record and then its stored file.
 */
export function adventurePictureAdapter(
  picture: PlaysetPictureTableRow
): PictureFormAdapter {
  return {
    save: async (values) => {
      await updatePlaysetPicture({
        pictureId: picture.id,
        caption: values.caption.trim(),
        tags: values.tags,
        kind: values.kind,
        revealed: values.revealed,
      });
    },
    remove: async () => {
      await deletePlaysetPicture({ picture });
    },
  };
}
