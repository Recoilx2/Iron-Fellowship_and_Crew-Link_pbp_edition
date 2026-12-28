import { getSupabaseClient } from "config/supabase.config";
import { GMLocation } from "types/Locations.type";
import { createApiFunction } from "api-calls/createApiFunction";

interface Params {
  worldId: string;
  locationId: string;
  locationGMProperties: Partial<GMLocation>;
}

/**
 * Saves the structured GM-only fields of a location (descriptor, trouble
 * and the like). GM notes travel through the GM-only world note instead.
 * Only world GMs may write; the database enforces it.
 *
 * One field at a time is sent, as null for the rest, to the
 * update_world_location_gm_details database function, which merges
 * them over the stored row in a single statement (#988): two GMs
 * saving different details at the same moment keep both edits,
 * where the old read-merge-upsert from here lost one of them. A
 * cleared field travels as an empty string and still wins; only an
 * unmentioned field (null) keeps its stored value.
 */
export const updateLocationGMProperties = createApiFunction<Params, void>(
  async (params) => {
    const { locationId, locationGMProperties } = params;
    const { error } = await getSupabaseClient().rpc(
      "update_world_location_gm_details",
      {
        p_location_id: locationId,
        p_fields: locationGMProperties.fields ?? null,
        p_descriptor: locationGMProperties.descriptor ?? null,
        p_trouble: locationGMProperties.trouble ?? null,
        p_location_features: locationGMProperties.locationFeatures ?? null,
      }
    );
    if (error) {
      throw error;
    }
  },
  "Failed to update location."
);
