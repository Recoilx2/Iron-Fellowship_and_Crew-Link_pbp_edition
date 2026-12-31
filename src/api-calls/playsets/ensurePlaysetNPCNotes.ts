import { npcKindDefinition } from "./adventureKinds/npcKind";
import { ensurePlaysetItemNotes } from "./_playsetItemApi";

/**
 * Creates the missing note rows for one playset NPC (#364), so its
 * public and GM-only notes always have a row to hold content.
 * Row-level security allows the inserts only for the playset's
 * creator. A concurrent creator may win the race for a side; that
 * side then resolves to the row that landed. The notes column comes
 * from the NPC definition (#882).
 */
export async function ensurePlaysetNPCNotes(params: {
  playsetId: string;
  npcId: string;
}): Promise<{ publicNoteId: string; gmNoteId: string }> {
  const parentColumn = npcKindDefinition.noteParentColumn;
  if (!parentColumn) {
    throw new Error("The NPC kind definition names no notes column.");
  }
  return ensurePlaysetItemNotes({
    playsetId: params.playsetId,
    parentColumn,
    itemId: params.npcId,
  });
}
