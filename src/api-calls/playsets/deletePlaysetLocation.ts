import { placeKindDefinition } from "./adventureKinds/placeKind";
import { deletePlaysetItem } from "./_playsetItemApi";

/**
 * Deletes one playset location (#363) the caller created. Its stored
 * images go first (#485): when that removal fails the row is left
 * standing. Its GM details, notes and note contents go with the row
 * through cascade deletes. Row-level security refuses anyone else's
 * row (no row comes back), which fails with the usual generic message.
 * The kind's table and messages come from its definition (#810).
 */
export const deletePlaysetLocation = deletePlaysetItem<{ locationId: string }>(
  placeKindDefinition.table,
  (params) => params.locationId,
  placeKindDefinition.notFoundMessage,
  placeKindDefinition.deleteFailure
);
