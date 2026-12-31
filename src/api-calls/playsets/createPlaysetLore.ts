import { loreKindDefinition } from "./adventureKinds/loreKind";
import { createPlaysetItem } from "./_playsetItemApi";

/**
 * Adds one lore entry (#365) to a playset the caller created and
 * returns its row. Content arrives through the builder or import
 * (later tickets), which insert through here; row-level security
 * lets only the playset's creator write. Any failure throws and
 * takes the usual generic message. The kind's table, columns,
 * reader, input mapper and messages come from its definition
 * (#798); the item helper stays the shared body.
 */
export const createPlaysetLore = createPlaysetItem({
  ...loreKindDefinition,
  label: loreKindDefinition.labels.singular,
});
