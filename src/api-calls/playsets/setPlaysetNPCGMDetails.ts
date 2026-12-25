import {
  PLAYSET_NPC_GM_DETAILS_COLUMNS,
  PLAYSET_NPC_GM_DETAILS_TABLE,
  playsetNPCGMDetailsInputToColumns,
  readPlaysetNPCGMDetailsRow,
  type PlaysetNPCGMDetailsInput,
  type PlaysetNPCGMDetailsTableRow,
} from "./_getRef";
import { setPlaysetItemGMDetails } from "./_playsetItemApi";

/**
 * Writes one playset NPC's GM details (#364), creating its single
 * details row on first write, and returns the row as it now stands.
 * Only the fields given are sent. Row-level security allows the write
 * only for the playset's creator. Any failure throws and takes the
 * usual generic message.
 */
export const setPlaysetNPCGMDetails = setPlaysetItemGMDetails<
  { npcId: string } & PlaysetNPCGMDetailsInput,
  PlaysetNPCGMDetailsInput,
  PlaysetNPCGMDetailsTableRow
>(
  {
    table: PLAYSET_NPC_GM_DETAILS_TABLE,
    columns: PLAYSET_NPC_GM_DETAILS_COLUMNS,
    idColumn: "npc_id",
    inputToColumns: playsetNPCGMDetailsInputToColumns,
    readRow: readPlaysetNPCGMDetailsRow,
    failure: "Failed to save playset NPC GM details.",
  },
  (params) => params.npcId,
  // The input mappers send only their mapped fields, so the id key
  // riding along on params is never sent.
  (params) => params
);
