import { placeKindDefinition } from "./adventureKinds/placeKind";
import { createPlaysetItem } from "./_playsetItemApi";

/**
 * Adds one location (#363) to a playset the caller created and returns
 * its row. Content arrives through the builder or import (later
 * tickets), which insert through here; row-level security lets only
 * the playset's creator write, and the database refuses a parent
 * location from another playset. Any failure throws and takes the
 * usual generic message. The kind's table, columns, reader, input
 * mapper and messages come from its definition (#810); the item
 * helper stays the shared body.
 */
export const createPlaysetLocation = createPlaysetItem({
  ...placeKindDefinition,
  label: placeKindDefinition.labels.singular,
});
