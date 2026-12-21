import { getSupabaseClient } from "config/supabase.config";
import {
  noteDocumentName,
  noteDocumentStore,
  playsetNoteRef,
} from "api-calls/notes/noteDocument";
import {
  PLAYSET_NPC_GM_DETAILS_COLUMNS,
  PLAYSET_NPC_GM_DETAILS_TABLE,
  PLAYSET_NPCS_TABLE,
  PLAYSET_NPC_COLUMNS,
  PLAYSET_NOTE_COLUMNS,
  PLAYSET_NOTES_TABLE,
  readPlaysetNPCGMDetailsRow,
  readPlaysetNPCRow,
  readPlaysetNoteRow,
  type PlaysetNPCGMDetailsTableRow,
  type PlaysetNPCTableRow,
  type PlaysetNPCView,
  type PlaysetNoteTableRow,
} from "./_getRef";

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
  const client = getSupabaseClient();
  const { data: npcData, error: npcError } = await client
    .from(PLAYSET_NPCS_TABLE)
    .select(PLAYSET_NPC_COLUMNS)
    .eq("playset_id", params.playsetId)
    .order("created_at", { ascending: true });
  if (npcError) {
    throw new Error(`playset_npcs request failed: ${npcError.message}`);
  }
  const npcs = (npcData ?? [])
    .map(readPlaysetNPCRow)
    .filter((row): row is PlaysetNPCTableRow => row !== undefined);
  if (npcs.length === 0) {
    return [];
  }
  const npcIds = npcs.map((npc) => npc.id);

  const { data: gmData, error: gmError } = await client
    .from(PLAYSET_NPC_GM_DETAILS_TABLE)
    .select(PLAYSET_NPC_GM_DETAILS_COLUMNS)
    .in("npc_id", npcIds);
  if (gmError) {
    throw new Error(
      `playset_npc_gm_details request failed: ${gmError.message}`
    );
  }
  const gmDetailsByNPC = new Map(
    (gmData ?? [])
      .map(readPlaysetNPCGMDetailsRow)
      .filter(
        (row): row is PlaysetNPCGMDetailsTableRow => row !== undefined
      )
      .map((row) => [row.npc_id, row])
  );

  const { data: noteData, error: noteError } = await client
    .from(PLAYSET_NOTES_TABLE)
    .select(PLAYSET_NOTE_COLUMNS)
    .eq("playset_id", params.playsetId)
    .in("npc_id", npcIds);
  if (noteError) {
    throw new Error(`playset_notes request failed: ${noteError.message}`);
  }
  const notes = (noteData ?? [])
    .map(readPlaysetNoteRow)
    .filter((row): row is PlaysetNoteTableRow => row !== undefined);

  // Saved copies are read through the Note document module, the one
  // place browser code queries a note contents table (#430): it hands
  // back decoded Yjs bytes keyed by document name.
  const contentsByNote = new Map<string, Uint8Array | null>();
  if (notes.length > 0) {
    let saved: Map<string, Uint8Array | null>;
    try {
      saved = await noteDocumentStore.readSavedBytes(
        notes.map((note) => playsetNoteRef(note.id))
      );
    } catch (e) {
      throw new Error(
        `playset_note_contents request failed: ${
          e instanceof Error ? e.message : String(e)
        }`
      );
    }
    for (const note of notes) {
      contentsByNote.set(
        note.id,
        saved.get(noteDocumentName(playsetNoteRef(note.id))) ?? null
      );
    }
  }

  return npcs.map((npc) => {
    const view: PlaysetNPCView = {
      npc,
      gmDetails: gmDetailsByNPC.get(npc.id),
      publicNote: undefined,
      gmOnlyNote: undefined,
    };
    for (const note of notes) {
      if (note.npc_id !== npc.id) {
        continue;
      }
      const noteView = {
        note,
        content: contentsByNote.get(note.id) ?? null,
      };
      if (note.gm_only) {
        view.gmOnlyNote = noteView;
      } else {
        view.publicNote = noteView;
      }
    }
    return view;
  });
}
