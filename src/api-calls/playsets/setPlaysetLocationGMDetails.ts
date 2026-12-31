import { placeKindDefinition } from "./adventureKinds/placeKind";
import type {
  PlaysetLocationGMDetailsInput,
  PlaysetLocationGMDetailsTableRow,
} from "./_getRef";
import { setPlaysetItemGMDetails } from "./_playsetItemApi";

/**
 * Writes one playset location's GM details (#363), creating its single
 * details row on first write, and returns the row as it now stands.
 * Only the fields given are sent. Row-level security allows the write
 * only for the playset's creator. Any failure throws and takes the
 * usual generic message. The GM details table, columns, reader,
 * input mapper and message come from the place definition (#810).
 */
export const setPlaysetLocationGMDetails = setPlaysetItemGMDetails<
  { locationId: string } & PlaysetLocationGMDetailsInput,
  PlaysetLocationGMDetailsInput,
  PlaysetLocationGMDetailsTableRow
>(
  {
    table: placeKindDefinition.gmDetailsTable,
    columns: placeKindDefinition.gmDetailsColumns,
    idColumn: placeKindDefinition.gmDetailsIdColumn,
    inputToColumns: placeKindDefinition.gmDetailsInputToColumns,
    readRow: placeKindDefinition.readGMDetailsRow,
    failure: placeKindDefinition.gmDetailsFailure,
  },
  (params) => params.locationId,
  // The input mappers send only their mapped fields, so the id key
  // riding along on params is never sent.
  (params) => params
);
