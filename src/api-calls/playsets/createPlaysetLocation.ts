import {
  PLAYSET_LOCATION_COLUMNS,
  PLAYSET_LOCATIONS_TABLE,
  playsetLocationInputToColumns,
  readPlaysetLocationRow,
  type PlaysetLocationInput,
  type PlaysetLocationTableRow,
} from "./_getRef";
import { createPlaysetItem, type PlaysetItemKind } from "./_playsetItemApi";

/**
 * Adds one location (#363) to a playset the caller created and returns
 * its row. Content arrives through the builder or import (later
 * tickets), which insert through here; row-level security lets only
 * the playset's creator write, and the database refuses a parent
 * location from another playset. Any failure throws and takes the
 * usual generic message.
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

export const createPlaysetLocation = createPlaysetItem(locationKind);
