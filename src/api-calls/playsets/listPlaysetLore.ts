import { loreKindDefinition } from "./adventureKinds/loreKind";
import type { PlaysetLoreView } from "./_getRef";
import { listPlaysetItems } from "./_playsetItemApi";

/**
 * Every lore entry of one playset (#365), oldest first, each with its
 * public and GM-only notes with their saved content -- everything the
 * creator's Lore section shows. Lore has no GM details table (world
 * lore has none either), so there is no GM-details read. Row-level
 * security is creator-only, so any other signed-in user reads an
 * empty list. A failed read rejects: callers must not mistake a
 * failure for no lore. The kind's table, columns, reader and notes
 * column come from its definition (#798).
 */
export async function listPlaysetLore(params: {
  playsetId: string;
}): Promise<PlaysetLoreView[]> {
  const parentColumn = loreKindDefinition.noteParentColumn;
  if (!parentColumn) {
    throw new Error("The lore kind definition names no notes column.");
  }
  const entries = await listPlaysetItems({
    playsetId: params.playsetId,
    table: loreKindDefinition.table,
    columns: loreKindDefinition.columns,
    readRow: loreKindDefinition.readRow,
    parentColumn,
    noteParentId: (note) => note.lore_id,
  });
  return entries.map((entry) => ({
    lore: entry.item,
    publicNote: entry.publicNote,
    gmOnlyNote: entry.gmOnlyNote,
  }));
}
