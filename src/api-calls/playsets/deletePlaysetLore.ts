import { PLAYSET_LORE_TABLE } from "./_getRef";
import { deletePlaysetItem } from "./_playsetItemApi";

/**
 * Deletes one playset lore entry (#365) the caller created. Its
 * stored images go first (#485): when that removal fails the row is
 * left standing. Its notes and note contents go with the row through
 * cascade deletes. Row-level security refuses anyone else's row (no
 * row comes back), which fails with the usual generic message.
 */
export const deletePlaysetLore = deletePlaysetItem<{ loreId: string }>(
  PLAYSET_LORE_TABLE,
  (params) => params.loreId,
  "Playset lore entry not found",
  "Failed to delete playset lore entry."
);
