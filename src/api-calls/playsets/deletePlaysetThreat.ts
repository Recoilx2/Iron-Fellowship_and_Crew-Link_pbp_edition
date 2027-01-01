import { threatKindDefinition } from "./adventureKinds/threatKind";
import { deletePlaysetItem } from "./_playsetItemApi";

/**
 * Deletes one adventure threat (#840) the caller created. Its stored
 * images go first (#485): when that removal fails the row is left
 * standing. Its GM details go with the row through the cascade. Row
 * level security refuses anyone else's row (no row comes back), which
 * fails with the kind's not-found message. The kind's table and
 * messages come from its definition (#822), as the NPCs, locations and
 * lore deletes take theirs.
 */
export const deletePlaysetThreat = deletePlaysetItem<{ threatId: string }>(
  threatKindDefinition.table,
  (params) => params.threatId,
  threatKindDefinition.notFoundMessage,
  threatKindDefinition.deleteFailure
);
