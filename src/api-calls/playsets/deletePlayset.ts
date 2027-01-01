import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { PLAYSETS_TABLE } from "./_getRef";
import { countPlaysetCampaignWorlds } from "./countPlaysetCampaignWorlds";
import {
  deletePlaysetImageFolder,
  deleteStorageFolder,
  PICTURE_LIBRARY_BUCKET,
} from "./playsetImages";

/** What deleting an adventure came to (#833). */
export type DeletePlaysetResult =
  | { outcome: "deleted"; campaignCount: 0 }
  | { outcome: "in-use"; campaignCount: number };

/**
 * Deletes a playset the caller created (#362) and its rows, unless a
 * campaign uses it (#833): the creator-only count of campaign worlds
 * started from it (#830) is asked first and no file is removed until
 * it reads zero. When some campaign uses it, nothing is touched and
 * the caller offers Archive instead, so deleting an adventure can
 * never break a running campaign. When none does, every object under
 * the old item pictures' folder goes first (#485), then the
 * picture-library folder, then the row, whose books, staging and
 * items go with it; when a removal fails the row is left standing, so
 * no file is orphaned under a deleted playset. Row-level security
 * refuses anyone else's row (no row comes back), which fails with the
 * usual generic message.
 *
 * Known tiny gap (#833): a campaign started between the count and the
 * row delete makes the row delete refuse after the files went; the
 * creator sees the generic refusal and Archive is still the way out.
 * Not closed here.
 */
export const deletePlayset = createApiFunction<
  { playsetId: string },
  DeletePlaysetResult
>(async (params) => {
  const campaignCount = await countPlaysetCampaignWorlds({
    playsetId: params.playsetId,
  });
  if (campaignCount > 0) {
    return { outcome: "in-use", campaignCount };
  }
  await deletePlaysetImageFolder(params.playsetId);
  await deleteStorageFolder(
    PICTURE_LIBRARY_BUCKET,
    `playsets/${params.playsetId}`
  );
  const { data, error } = await getSupabaseClient()
    .from(PLAYSETS_TABLE)
    .delete()
    .eq("id", params.playsetId)
    .select("id");
  if (error) {
    throw error;
  }
  if (!data || data.length === 0) {
    throw new Error("Playset not found");
  }
  return { outcome: "deleted", campaignCount: 0 };
}, "Failed to delete playset.");
