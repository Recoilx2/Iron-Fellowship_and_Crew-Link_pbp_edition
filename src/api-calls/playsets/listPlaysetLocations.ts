import {
  PLAYSET_LOCATION_COLUMNS,
  PLAYSET_LOCATION_GM_DETAILS_COLUMNS,
  PLAYSET_LOCATION_GM_DETAILS_TABLE,
  PLAYSET_LOCATIONS_TABLE,
  readPlaysetLocationGMDetailsRow,
  readPlaysetLocationRow,
  type PlaysetLocationView,
} from "./_getRef";
import { listPlaysetItems } from "./_playsetItemApi";

/**
 * Every location of one playset (#363), oldest first, each with its GM
 * details and its public and GM-only notes with their saved content --
 * everything the creator's Locations section shows. Row-level security
 * is creator-only, so any other signed-in user reads an empty list. A
 * failed read rejects: callers must not mistake a failure for no
 * locations.
 */
export async function listPlaysetLocations(params: {
  playsetId: string;
}): Promise<PlaysetLocationView[]> {
  const entries = await listPlaysetItems({
    playsetId: params.playsetId,
    table: PLAYSET_LOCATIONS_TABLE,
    columns: PLAYSET_LOCATION_COLUMNS,
    readRow: readPlaysetLocationRow,
    gmTable: PLAYSET_LOCATION_GM_DETAILS_TABLE,
    gmColumns: PLAYSET_LOCATION_GM_DETAILS_COLUMNS,
    gmIdColumn: "location_id",
    readGMRow: readPlaysetLocationGMDetailsRow,
    gmParentId: (row) => row.location_id,
    parentColumn: "location_id",
    noteParentId: (note) => note.location_id,
  });
  return entries.map((entry) => ({
    location: entry.item,
    gmDetails: entry.gmDetails,
    publicNote: entry.publicNote,
    gmOnlyNote: entry.gmOnlyNote,
  }));
}
