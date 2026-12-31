import { placeKindDefinition } from "./adventureKinds/placeKind";
import { ensurePlaysetItemNotes } from "./_playsetItemApi";

/**
 * Creates the missing note rows for one playset location (#363), so
 * its public and GM-only notes always have a row to hold content.
 * Row-level security allows the inserts only for the playset's
 * creator. A concurrent creator may win the race for a side; that
 * side then resolves to the row that landed. The notes column comes
 * from the place definition (#810).
 */
export async function ensurePlaysetLocationNotes(params: {
  playsetId: string;
  locationId: string;
}): Promise<{ publicNoteId: string; gmNoteId: string }> {
  const parentColumn = placeKindDefinition.noteParentColumn;
  if (!parentColumn) {
    throw new Error("The place kind definition names no notes column.");
  }
  return ensurePlaysetItemNotes({
    playsetId: params.playsetId,
    parentColumn,
    itemId: params.locationId,
  });
}
