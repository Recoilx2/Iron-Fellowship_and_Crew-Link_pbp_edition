import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import {
  PLAYSET_NOTE_CONTENT_COLUMNS,
  PLAYSET_NOTE_CONTENTS_TABLE,
  readPlaysetNoteContentRow,
  type PlaysetNoteContentTableRow,
} from "./_getRef";

/**
 * Saves one playset note's content (#363) as base64 Yjs text, creating
 * its contents row on first save, and returns the row as it now
 * stands. Callers encode and decode at their edge (see
 * api-calls/notes/noteContent.ts); the bytes stay opaque here.
 * Row-level security allows the write only for the playset's creator.
 * Any failure throws and takes the usual generic message.
 */
export const setPlaysetNoteContent = createApiFunction<
  { noteId: string; content: string | null },
  PlaysetNoteContentTableRow
>(async (params) => {
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_NOTE_CONTENTS_TABLE)
    .upsert(
      { note_id: params.noteId, content: params.content },
      { onConflict: "note_id" }
    )
    .select(PLAYSET_NOTE_CONTENT_COLUMNS)
    .single();
  if (error) {
    throw error;
  }
  const row = readPlaysetNoteContentRow(data);
  if (!row) {
    throw new Error("Failed to save playset note content.");
  }
  return row;
}, "Failed to save playset note content.");
