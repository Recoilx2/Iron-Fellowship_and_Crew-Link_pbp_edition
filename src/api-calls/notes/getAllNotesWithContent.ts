import { getSupabaseClient } from "config/supabase.config";
import {
  CHARACTER_NOTES_TABLE,
  CAMPAIGN_NOTES_TABLE,
  type CharacterNoteRow,
  type CampaignNoteRow,
} from "./_getRef";
import {
  campaignNoteRef,
  characterNoteRef,
  noteDocumentName,
  noteDocumentStore,
  type NoteDocumentStore,
  type NoteRef,
} from "./noteDocument";
import { NoteDocument } from "./_notes.type";

export interface NoteWithContent {
  noteId: string;
  meta: NoteDocument;
  content: Uint8Array | null;
}

interface NotesTables {
  notesTable: string;
  parentColumn: string;
  refFor: (noteId: string) => NoteRef;
}

const CHARACTER_TABLES: NotesTables = {
  notesTable: CHARACTER_NOTES_TABLE,
  parentColumn: "character_id",
  refFor: characterNoteRef,
};

const CAMPAIGN_TABLES: NotesTables = {
  notesTable: CAMPAIGN_NOTES_TABLE,
  parentColumn: "campaign_id",
  refFor: campaignNoteRef,
};

async function getSupabaseNotesWithContent(
  tables: NotesTables,
  parentId: string,
  onlyShared: boolean | undefined,
  store: NoteDocumentStore
): Promise<NoteWithContent[]> {
  const client = getSupabaseClient();
  let notesQuery = client
    .from(tables.notesTable)
    .select("*")
    .eq(tables.parentColumn, parentId);
  if (onlyShared) {
    notesQuery = notesQuery.eq("shared", true);
  }
  const { data: notes, error: notesError } = await notesQuery;
  if (notesError) {
    throw notesError;
  }
  const rows = (notes ?? []) as unknown as Array<
    CharacterNoteRow | CampaignNoteRow
  >;
  if (rows.length === 0) {
    return [];
  }
  // Note text comes from the Note document module's bulk saved-copy read
  // (ticket #426), never from the contents tables here, so exports stay
  // one bulk read per source instead of a session per note.
  const refs = rows.map((row) => tables.refFor(row.id));
  const saved = await store.readSavedBytes(refs);
  return rows.map((row) => ({
    noteId: row.id,
    meta: { title: row.title, order: row.sort_order, shared: row.shared },
    content: saved.get(noteDocumentName(tables.refFor(row.id))) ?? null,
  }));
}

export async function getAllNotesWithContent(params: {
  source: "campaign" | "character";
  ownerId: string;
  onlyShared?: boolean;
  /** The Note document store; defaults to the app's module store. */
  store?: NoteDocumentStore;
}): Promise<NoteWithContent[]> {
  const { source, ownerId, onlyShared, store } = params;

  return getSupabaseNotesWithContent(
    source === "campaign" ? CAMPAIGN_TABLES : CHARACTER_TABLES,
    ownerId,
    onlyShared,
    store ?? noteDocumentStore
  );
}
