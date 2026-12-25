import {
  PLAYSET_LOCATION_GM_DETAILS_COLUMNS,
  PLAYSET_LOCATION_GM_DETAILS_TABLE,
  playsetLocationGMDetailsInputToColumns,
  readPlaysetLocationGMDetailsRow,
  type PlaysetLocationGMDetailsInput,
  type PlaysetLocationGMDetailsTableRow,
} from "./_getRef";
import { setPlaysetItemGMDetails } from "./_playsetItemApi";

/**
 * Writes one playset location's GM details (#363), creating its single
 * details row on first write, and returns the row as it now stands.
 * Only the fields given are sent. Row-level security allows the write
 * only for the playset's creator. Any failure throws and takes the
 * usual generic message.
 */
export const setPlaysetLocationGMDetails = setPlaysetItemGMDetails<
  { locationId: string } & PlaysetLocationGMDetailsInput,
  PlaysetLocationGMDetailsInput,
  PlaysetLocationGMDetailsTableRow
>(
  {
    table: PLAYSET_LOCATION_GM_DETAILS_TABLE,
    columns: PLAYSET_LOCATION_GM_DETAILS_COLUMNS,
    idColumn: "location_id",
    inputToColumns: playsetLocationGMDetailsInputToColumns,
    readRow: readPlaysetLocationGMDetailsRow,
    failure: "Failed to save playset location GM details.",
  },
  (params) => params.locationId,
  // The input mappers send only their mapped fields, so the id key
  // riding along on params is never sent.
  (params) => params
);
