import { ensurePlaysetItemNotes } from "./_playsetItemApi";

/**
 * Creates the missing note rows for one playset lore entry (#365), so
 * its public and GM-only notes always have a row to hold content.
 * Row-level security allows the inserts only for the playset's
 * creator. A concurrent creator may win the race for a side; that
 * side then resolves to the row that landed.
 */
export async function ensurePlaysetLoreNotes(params: {
  playsetId: string;
  loreId: string;
}): Promise<{ publicNoteId: string; gmNoteId: string }> {
  return ensurePlaysetItemNotes({
    playsetId: params.playsetId,
    parentColumn: "lore_id",
    itemId: params.loreId,
  });
}
