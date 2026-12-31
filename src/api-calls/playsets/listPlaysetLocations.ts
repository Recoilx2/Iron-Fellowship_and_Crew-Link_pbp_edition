import { placeKindDefinition } from "./adventureKinds/placeKind";
import type { PlaysetLocationView } from "./_getRef";
import { listPlaysetItems } from "./_playsetItemApi";

/**
 * Every location of one playset (#363), oldest first, each with its GM
 * details and its public and GM-only notes with their saved content --
 * everything the creator's Locations section shows. Row-level security
 * is creator-only, so any other signed-in user reads an empty list. A
 * failed read rejects: callers must not mistake a failure for no
 * locations. The kind's tables, columns, readers and notes column
 * come from its definition (#810).
 */
export async function listPlaysetLocations(params: {
  playsetId: string;
}): Promise<PlaysetLocationView[]> {
  const parentColumn = placeKindDefinition.noteParentColumn;
  if (!parentColumn) {
    throw new Error("The place kind definition names no notes column.");
  }
  const entries = await listPlaysetItems({
    playsetId: params.playsetId,
    table: placeKindDefinition.table,
    columns: placeKindDefinition.columns,
    readRow: placeKindDefinition.readRow,
    gmTable: placeKindDefinition.gmDetailsTable,
    gmColumns: placeKindDefinition.gmDetailsColumns,
    gmIdColumn: placeKindDefinition.gmDetailsIdColumn,
    readGMRow: placeKindDefinition.readGMDetailsRow,
    gmParentId: (row) => row.location_id,
    parentColumn,
    noteParentId: (note) => note.location_id,
  });
  return entries.map((entry) => ({
    location: entry.item,
    gmDetails: entry.gmDetails,
    publicNote: entry.publicNote,
    gmOnlyNote: entry.gmOnlyNote,
  }));
}
