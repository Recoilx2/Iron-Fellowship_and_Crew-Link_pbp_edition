import { npcKindDefinition } from "./adventureKinds/npcKind";
import type {
  PlaysetNPCGMDetailsInput,
  PlaysetNPCGMDetailsTableRow,
} from "./_getRef";
import { setPlaysetItemGMDetails } from "./_playsetItemApi";

/**
 * Writes one playset NPC's GM details (#364), creating its single
 * details row on first write, and returns the row as it now stands.
 * Only the fields given are sent. Row-level security allows the write
 * only for the playset's creator. Any failure throws and takes the
 * usual generic message. The GM details table, columns, reader,
 * input mapper and message come from the NPC definition (#882).
 */
export const setPlaysetNPCGMDetails = setPlaysetItemGMDetails<
  { npcId: string } & PlaysetNPCGMDetailsInput,
  PlaysetNPCGMDetailsInput,
  PlaysetNPCGMDetailsTableRow
>(
  {
    table: npcKindDefinition.gmDetailsTable,
    columns: npcKindDefinition.gmDetailsColumns,
    idColumn: npcKindDefinition.gmDetailsIdColumn,
    inputToColumns: npcKindDefinition.gmDetailsInputToColumns,
    readRow: npcKindDefinition.readGMDetailsRow,
    failure: npcKindDefinition.gmDetailsFailure,
  },
  (params) => params.npcId,
  // The input mappers send only their mapped fields, so the id key
  // riding along on params is never sent.
  (params) => params
);
