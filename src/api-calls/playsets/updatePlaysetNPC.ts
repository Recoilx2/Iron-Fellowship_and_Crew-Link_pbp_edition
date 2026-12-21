import {
  PLAYSET_NPC_COLUMNS,
  PLAYSET_NPCS_TABLE,
  playsetNPCInputToColumns,
  readPlaysetNPCRow,
  type PlaysetNPCInput,
  type PlaysetNPCTableRow,
} from "./_getRef";
import { updatePlaysetItem, type PlaysetItemKind } from "./_playsetItemApi";

/**
 * Updates one playset NPC (#364) and returns the row as it now stands.
 * Only the fields given are sent; a name is trimmed and must not be
 * blank. Row-level security allows the update only on the caller's own
 * playsets, so anyone else's row comes back as a failed read, and the
 * database refuses a last location from another playset. Any failure
 * throws and takes the usual generic message.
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

export const updatePlaysetNPC = updatePlaysetItem<
  { npcId: string } & PlaysetNPCInput,
  PlaysetNPCInput,
  PlaysetNPCTableRow
>(
  npcKind,
  (params) => params.npcId,
  // The input mappers send only their mapped fields, so the id key
  // riding along on params is never sent.
  (params) => params
);
