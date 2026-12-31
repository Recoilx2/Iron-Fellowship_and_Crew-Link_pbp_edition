import { npcKindDefinition } from "./adventureKinds/npcKind";
import { createPlaysetItem } from "./_playsetItemApi";

/**
 * Adds one NPC (#364) to a playset the caller created and returns its
 * row. Content arrives through the builder or import (later tickets),
 * which insert through here; row-level security lets only the playset's
 * creator write, and the database refuses a last location from another
 * playset. Any failure throws and takes the usual generic message.
 * The kind's table, columns, reader, input mapper and messages come
 * from its definition (#882); the item helper stays the shared body.
 */
export const createPlaysetNPC = createPlaysetItem({
  ...npcKindDefinition,
  label: npcKindDefinition.labels.singular,
});
