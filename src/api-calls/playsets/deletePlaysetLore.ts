import { loreKindDefinition } from "./adventureKinds/loreKind";
import { deletePlaysetItem } from "./_playsetItemApi";

/**
 * Deletes one playset lore entry (#365) the caller created. Its
 * stored images go first (#485): when that removal fails the row is
 * left standing. Its notes and note contents go with the row through
 * cascade deletes. Row-level security refuses anyone else's row (no
 * row comes back), which fails with the usual generic message. The
 * kind's table and messages come from its definition (#798).
 */
export const deletePlaysetLore = deletePlaysetItem<{ loreId: string }>(
  loreKindDefinition.table,
  (params) => params.loreId,
  loreKindDefinition.notFoundMessage,
  loreKindDefinition.deleteFailure
);
