import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import { normalizeContentFilterSelection } from "functions/contentFilter";
import {
  PLAYSETS_TABLE,
  PLAYSET_ROW_COLUMNS,
  readPlaysetRow,
  type PlaysetContentFilter,
  type PlaysetTableRow,
} from "./_getRef";

/**
 * Updates a playset's name, description, introduction, content
 * filter (#375), suggested ruleset (#742), uses-setting-truths switch
 * (#812), its sharing switch (#828) and/or its archived time (#830)
 * and returns the row as it now
 * stands. Only the fields
 * given are sent; a name is trimmed
 * and must not be blank; the filter is stored normalized (an empty
 * one as {}); a suggested ruleset id of null clears the suggestion;
 * an archived time of null unarchives the adventure.
 * Row-level security allows the update only on the caller's own
 * playsets, so anyone else's row comes back as a failed read. Any
 * failure throws and takes the usual generic message.
 */
export const updatePlayset = createApiFunction<
  {
    playsetId: string;
    name?: string;
    description?: string;
    introduction?: string;
    contentFilter?: PlaysetContentFilter;
    suggestedRulesetId?: string | null;
    useSettingTruths?: boolean;
    shared?: boolean;
    archivedAt?: string | null;
  },
  PlaysetTableRow
>(async (params) => {
  const payload: {
    name?: string;
    description?: string;
    introduction?: string;
    content_filter?: PlaysetContentFilter;
    suggested_ruleset_id?: string | null;
    use_setting_truths?: boolean;
    shared?: boolean;
    archived_at?: string | null;
  } = {};
  if (params.name !== undefined) {
    const name = params.name.trim();
    if (!name) {
      throw new Error("A playset needs a name.");
    }
    payload.name = name;
  }
  if (params.description !== undefined) {
    payload.description = params.description;
  }
  if (params.introduction !== undefined) {
    payload.introduction = params.introduction;
  }
  if (params.contentFilter !== undefined) {
    payload.content_filter = normalizeContentFilterSelection(
      params.contentFilter,
    );
  }
  if (params.suggestedRulesetId !== undefined) {
    payload.suggested_ruleset_id = params.suggestedRulesetId;
  }
  if (params.useSettingTruths !== undefined) {
    payload.use_setting_truths = params.useSettingTruths;
  }
  if (params.shared !== undefined) {
    payload.shared = params.shared;
  }
  if (params.archivedAt !== undefined) {
    payload.archived_at = params.archivedAt;
  }
  if (Object.keys(payload).length === 0) {
    throw new Error("Nothing to update on the playset.");
  }
  const { data, error } = await getSupabaseClient()
    .from(PLAYSETS_TABLE)
    .update(payload)
    .eq("id", params.playsetId)
    .select(PLAYSET_ROW_COLUMNS)
    .single();
  if (error) {
    throw error;
  }
  const row = readPlaysetRow(data);
  if (!row) {
    throw new Error("Failed to update playset.");
  }
  return row;
}, "Failed to update playset.");
