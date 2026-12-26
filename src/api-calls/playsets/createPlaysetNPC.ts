import {
  PLAYSET_NPC_COLUMNS,
  PLAYSET_NPCS_TABLE,
  playsetNPCInputToColumns,
  readPlaysetNPCRow,
  type PlaysetNPCInput,
  type PlaysetNPCTableRow,
} from "./_getRef";
import { createPlaysetItem, type PlaysetItemKind } from "./_playsetItemApi";

/**
 * Adds one NPC (#364) to a playset the caller created and returns its
 * row. Content arrives through the builder or import (later tickets),
 * which insert through here; row-level security lets only the playset's
 * creator write, and the database refuses a last location from another
 * playset. Any failure throws and takes the usual generic message.
 */
const npcKind: PlaysetItemKind<PlaysetNPCInput, PlaysetNPCTableRow> = {
  table: PLAYSET_NPCS_TABLE,
  columns: PLAYSET_NPC_COLUMNS,
  inputToColumns: playsetNPCInputToColumns,
  readRow: readPlaysetNPCRow,
  label: "playset NPC",
  createFailure: "Failed to create playset NPC.",
  updateFailure: "Failed to update playset NPC.",
};

export const createPlaysetNPC = createPlaysetItem(npcKind);
