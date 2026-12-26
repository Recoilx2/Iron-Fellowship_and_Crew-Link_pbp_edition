import {
  PLAYSET_LORE_COLUMNS,
  PLAYSET_LORE_TABLE,
  playsetLoreInputToColumns,
  readPlaysetLoreRow,
  type PlaysetLoreInput,
  type PlaysetLoreTableRow,
} from "./_getRef";
import { createPlaysetItem, type PlaysetItemKind } from "./_playsetItemApi";

/**
 * Adds one lore entry (#365) to a playset the caller created and
 * returns its row. Content arrives through the builder or import
 * (later tickets), which insert through here; row-level security
 * lets only the playset's creator write. Any failure throws and
 * takes the usual generic message.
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

export const createPlaysetLore = createPlaysetItem(loreKind);
