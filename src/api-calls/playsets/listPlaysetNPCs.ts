import {
  PLAYSET_NPC_GM_DETAILS_COLUMNS,
  PLAYSET_NPC_GM_DETAILS_TABLE,
  PLAYSET_NPCS_TABLE,
  PLAYSET_NPC_COLUMNS,
  readPlaysetNPCGMDetailsRow,
  readPlaysetNPCRow,
  type PlaysetNPCView,
} from "./_getRef";
import { listPlaysetItems } from "./_playsetItemApi";

/**
 * Every NPC of one playset (#364), oldest first, each with its GM
 * details and its public and GM-only notes with their saved content --
 * everything the creator's NPCs section shows. Row-level security is
 * creator-only, so any other signed-in user reads an empty list. A
 * failed read rejects: callers must not mistake a failure for no NPCs.
 */
export async function listPlaysetNPCs(params: {
  playsetId: string;
}): Promise<PlaysetNPCView[]> {
  const entries = await listPlaysetItems({
    playsetId: params.playsetId,
    table: PLAYSET_NPCS_TABLE,
    columns: PLAYSET_NPC_COLUMNS,
    readRow: readPlaysetNPCRow,
    gmTable: PLAYSET_NPC_GM_DETAILS_TABLE,
    gmColumns: PLAYSET_NPC_GM_DETAILS_COLUMNS,
    gmIdColumn: "npc_id",
    readGMRow: readPlaysetNPCGMDetailsRow,
    gmParentId: (row) => row.npc_id,
    parentColumn: "npc_id",
    noteParentId: (note) => note.npc_id,
  });
  return entries.map((entry) => ({
    npc: entry.item,
    gmDetails: entry.gmDetails,
    publicNote: entry.publicNote,
    gmOnlyNote: entry.gmOnlyNote,
  }));
}
