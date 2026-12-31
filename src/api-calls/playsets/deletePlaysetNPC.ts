import { npcKindDefinition } from "./adventureKinds/npcKind";
import { deletePlaysetItem } from "./_playsetItemApi";

/**
 * Deletes one playset NPC (#364) the caller created. Its stored images
 * go first (#485): when that removal fails the row is left standing.
 * Its GM details, notes and note contents go with the row through
 * cascade deletes. Row-level security refuses anyone else's row (no
 * row comes back), which fails with the usual generic message.
 * The kind's table and messages come from its definition (#882).
 */
export const deletePlaysetNPC = deletePlaysetItem<{ npcId: string }>(
  npcKindDefinition.table,
  (params) => params.npcId,
  npcKindDefinition.notFoundMessage,
  npcKindDefinition.deleteFailure
);
