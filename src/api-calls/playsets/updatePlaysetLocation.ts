import {
  PLAYSET_LOCATION_COLUMNS,
  PLAYSET_LOCATIONS_TABLE,
  playsetLocationInputToColumns,
  readPlaysetLocationRow,
  type PlaysetLocationInput,
  type PlaysetLocationTableRow,
} from "./_getRef";
import { updatePlaysetItem, type PlaysetItemKind } from "./_playsetItemApi";

/**
 * Updates one playset location (#363) and returns the row as it now
 * stands. Only the fields given are sent; a name is trimmed and must
 * not be blank. Row-level security allows the update only on the
 * caller's own playsets, so anyone else's row comes back as a failed
 * read. Any failure throws and takes the usual generic message.
 */
const locationKind: PlaysetItemKind<
  PlaysetLocationInput,
  PlaysetLocationTableRow
> = {
  table: PLAYSET_LOCATIONS_TABLE,
  columns: PLAYSET_LOCATION_COLUMNS,
  inputToColumns: playsetLocationInputToColumns,
  readRow: readPlaysetLocationRow,
  label: "playset location",
  createFailure: "Failed to create playset location.",
  updateFailure: "Failed to update playset location.",
};

export const updatePlaysetLocation = updatePlaysetItem<
  { locationId: string } & PlaysetLocationInput,
  PlaysetLocationInput,
  PlaysetLocationTableRow
>(
  locationKind,
  (params) => params.locationId,
  // The input mappers send only their mapped fields, so the id key
  // riding along on params is never sent.
  (params) => params
);
