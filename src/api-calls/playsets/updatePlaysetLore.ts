import { loreKindDefinition } from "./adventureKinds/loreKind";
import type {
  PlaysetLoreInput,
  PlaysetLoreTableRow,
} from "./adventureKinds/loreKind";
import { updatePlaysetItem } from "./_playsetItemApi";

/**
 * Updates one playset lore entry (#365) and returns the row as it now
 * stands. Only the fields given are sent; a name is trimmed and must
 * not be blank. Row-level security allows the update only on the
 * caller's own playsets, so anyone else's row comes back as a failed
 * read. Any failure throws and takes the usual generic message. The
 * kind's table, columns, reader, input mapper and messages come
 * from its definition (#798); the item helper stays the shared body.
 */
export const updatePlaysetLore = updatePlaysetItem<
  { loreId: string } & PlaysetLoreInput,
  PlaysetLoreInput,
  PlaysetLoreTableRow
>(
  { ...loreKindDefinition, label: loreKindDefinition.labels.singular },
  (params) => params.loreId,
  // The input mappers send only their mapped fields, so the id key
  // riding along on params is never sent.
  (params) => params
);
