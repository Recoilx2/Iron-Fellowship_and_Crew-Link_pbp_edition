import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";

/**
 * Advances a character (#1389): one database call spends the experience,
 * adds the new asset with its starting abilities, marks the assets
 * advanced from as completed and posts the note to the campaign. Only
 * the character's owner can; the database refuses anyone else.
 */
export const advanceCharacter = createApiFunction<
  {
    characterId: string;
    /** The new asset's Datasworn id and name. */
    assetId: string;
    assetName: string;
    /** The stored rows of the assets advanced from. */
    fromRowIds: string[];
    xp: number;
    enabledAbilities: Record<number, boolean>;
    order: number;
  },
  string
>(async (params) => {
  const { data, error } = await getSupabaseClient().rpc("advance_character", {
    p_character_id: params.characterId,
    p_asset_id: params.assetId,
    p_asset_name: params.assetName,
    p_from_row_ids: params.fromRowIds,
    p_xp: params.xp,
    p_enabled_abilities: params.enabledAbilities,
    p_sort_order: params.order,
  });
  if (error) {
    throw error;
  }
  return data as string;
}, "Could not advance your character.");
