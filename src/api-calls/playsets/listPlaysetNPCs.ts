import { npcKindDefinition } from "./adventureKinds/npcKind";
import type { PlaysetNPCView } from "./_getRef";
import { listPlaysetItems } from "./_playsetItemApi";

/**
 * Every NPC of one playset (#364), oldest first, each with its GM
 * details and its public and GM-only notes with their saved content --
 * everything the creator's NPCs section shows. Row-level security is
 * creator-only, so any other signed-in user reads an empty list. A
 * failed read rejects: callers must not mistake a failure for no NPCs.
 * The kind's tables, columns, readers and notes column come from its
 * definition (#882).
 */
export async function listPlaysetNPCs(params: {
  playsetId: string;
}): Promise<PlaysetNPCView[]> {
  const parentColumn = npcKindDefinition.noteParentColumn;
  if (!parentColumn) {
    throw new Error("The NPC kind definition names no notes column.");
  }
  const entries = await listPlaysetItems({
    playsetId: params.playsetId,
    table: npcKindDefinition.table,
    columns: npcKindDefinition.columns,
    readRow: npcKindDefinition.readRow,
    gmTable: npcKindDefinition.gmDetailsTable,
    gmColumns: npcKindDefinition.gmDetailsColumns,
    gmIdColumn: npcKindDefinition.gmDetailsIdColumn,
    readGMRow: npcKindDefinition.readGMDetailsRow,
    gmParentId: (row) => row.npc_id,
    parentColumn,
    noteParentId: (note) => note.npc_id,
  });
  return entries.map((entry) => ({
    npc: entry.item,
    gmDetails: entry.gmDetails,
    publicNote: entry.publicNote,
    gmOnlyNote: entry.gmOnlyNote,
  }));
}
