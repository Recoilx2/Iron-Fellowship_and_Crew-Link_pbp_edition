import {
  PLAYSET_LORE_COLUMNS,
  PLAYSET_LORE_TABLE,
  playsetLoreInputToColumns,
  readPlaysetLoreRow,
  type PlaysetLoreInput,
  type PlaysetLoreTableRow,
} from "./_getRef";
import { updatePlaysetItem, type PlaysetItemKind } from "./_playsetItemApi";

/**
 * Updates one playset lore entry (#365) and returns the row as it now
 * stands. Only the fields given are sent; a name is trimmed and must
 * not be blank. Row-level security allows the update only on the
 * caller's own playsets, so anyone else's row comes back as a failed
 * read. Any failure throws and takes the usual generic message.
 */
const loreKind: PlaysetItemKind<PlaysetLoreInput, PlaysetLoreTableRow> = {
  table: PLAYSET_LORE_TABLE,
  columns: PLAYSET_LORE_COLUMNS,
  inputToColumns: playsetLoreInputToColumns,
  readRow: readPlaysetLoreRow,
  label: "playset lore entry",
  createFailure: "Failed to create playset lore entry.",
  updateFailure: "Failed to update playset lore entry.",
};

export const updatePlaysetLore = updatePlaysetItem<
  { loreId: string } & PlaysetLoreInput,
  PlaysetLoreInput,
  PlaysetLoreTableRow
>(
  loreKind,
  (params) => params.loreId,
  // The input mappers send only their mapped fields, so the id key
  // riding along on params is never sent.
  (params) => params
);
