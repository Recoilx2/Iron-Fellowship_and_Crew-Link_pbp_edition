import {
  noteDocumentName,
  noteDocumentStore,
  worldNoteRef,
  type NoteDocumentStore,
} from "api-calls/notes/noteDocument";
import {
  getWorldItemNoteIds,
  type WorldNoteItemKind,
} from "api-calls/world/worldNotes";

/** One world item's public and GM-only note bytes for export. */
export interface WorldItemNoteBytes {
  notes: Uint8Array | null;
  gmNotes: Uint8Array | null;
}

/**
 * The shared world item notes export read (ticket #427): resolves each
 * item's public (and, when asked, GM-only) note ids, then bulk-reads
 * their saved bytes through the Note document module — never the world
 * note contents table directly — so one read replaces the three copies
 * the NPC, location and lore exporters used to carry. Items whose notes
 * cannot be read export null notes, as the per-item reads did before.
 * GM note ids are not resolved into the bulk read at all when
 * `includeGMNotes` is false.
 */
export async function getWorldItemNotesForExport(
  kind: WorldNoteItemKind,
  itemIds: string[],
  includeGMNotes: boolean,
  store: NoteDocumentStore = noteDocumentStore
): Promise<Map<string, WorldItemNoteBytes>> {
  const result = new Map<string, WorldItemNoteBytes>(
    itemIds.map((itemId) => [itemId, { notes: null, gmNotes: null }])
  );

  const idsByItem = await Promise.all(
    itemIds.map(async (itemId) => ({
      itemId,
      ids: await getWorldItemNoteIds(kind, itemId).catch(
        (): { publicNoteId?: string; gmNoteId?: string } => ({})
      ),
    }))
  );

  const refs = idsByItem.flatMap(({ ids }) => {
    const itemRefs = ids.publicNoteId
      ? [worldNoteRef(ids.publicNoteId)]
      : [];
    return includeGMNotes && ids.gmNoteId
      ? [...itemRefs, worldNoteRef(ids.gmNoteId)]
      : itemRefs;
  });
  if (refs.length === 0) {
    return result;
  }

  let saved: Map<string, Uint8Array | null>;
  try {
    saved = await store.readSavedBytes(refs);
  } catch {
    return result;
  }

  for (const { itemId, ids } of idsByItem) {
    const entry = result.get(itemId);
    if (!entry) continue;
    if (ids.publicNoteId) {
      entry.notes =
        saved.get(noteDocumentName(worldNoteRef(ids.publicNoteId))) ?? null;
    }
    if (includeGMNotes && ids.gmNoteId) {
      entry.gmNotes =
        saved.get(noteDocumentName(worldNoteRef(ids.gmNoteId))) ?? null;
    }
  }
  return result;
}
