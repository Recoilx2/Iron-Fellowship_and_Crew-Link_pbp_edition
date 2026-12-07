import {
  removeWorldImageFile,
  uploadWorldImageFile,
} from "api-calls/world/worldImageStorage";
import { updateLocation } from "./updateLocation";
import { createApiFunction } from "api-calls/createApiFunction";
import { MAX_MAP_BACKGROUND_DIMENSION } from "api-calls/storage/shrinkImage";
import { logError } from "functions/errorReference";

/**
 * Uploads a location's map background image, shrinking it in the browser
 * first. Only world GMs may write; the database and the bucket enforce it.
 */
export const uploadLocationMapBackgroundImage = createApiFunction<
  {
    worldId: string;
    locationId: string;
    image: File;
    oldImageFilename?: string;
  },
  void
>(async (params) => {
  const { worldId, locationId, image, oldImageFilename } = params;
  const filename = await uploadWorldImageFile(
    worldId,
    locationId,
    image,
    MAX_MAP_BACKGROUND_DIMENSION
  );
  await updateLocation({
    worldId,
    locationId,
    location: { mapBackgroundImageFilename: filename },
  });
  if (oldImageFilename && oldImageFilename !== filename) {
    await removeWorldImageFile(worldId, locationId, oldImageFilename).catch(
      (e) => logError("uploadLocationMapBackgroundImage", e)
    );
  }
}, "Failed to upload image");
