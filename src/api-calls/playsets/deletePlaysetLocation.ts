import { PLAYSET_LOCATIONS_TABLE } from "./_getRef";
import { deletePlaysetItem } from "./_playsetItemApi";

/**
 * Deletes one playset location (#363) the caller created. Its stored
 * images go first (#485): when that removal fails the row is left
 * standing. Its GM details, notes and note contents go with the row
 * through cascade deletes. Row-level security refuses anyone else's
 * row (no row comes back), which fails with the usual generic message.
 */
export const deletePlaysetLocation = deletePlaysetItem<{ locationId: string }>(
  PLAYSET_LOCATIONS_TABLE,
  (params) => params.locationId,
  "Playset location not found",
  "Failed to delete playset location."
);
