// Fixture for note-document-saved-copies.test.mjs (ticket #430): code of
// the kind the check must catch — browser reads and writes straight on
// a note's saved copy and on a world row's description column, outside
// the Note document module. This file lives under supabase/tests/ on
// purpose: the scanner runs over src/, so the fixture must never live
// there.
import { getSupabaseClient } from "config/supabase.config";
import { WORLD_NOTE_CONTENTS_TABLE } from "api-calls/world/worldNotes";

export async function writeCampaignNoteOutsideModule(
  noteId: string,
  content: string
): Promise<void> {
  await getSupabaseClient()
    .from("campaign_note_contents")
    .upsert({ note_id: noteId, content });
}

export async function writeWorldDescriptionOutsideModule(
  worldId: string,
  description: string
): Promise<void> {
  await getSupabaseClient()
    .from("worlds")
    .update({ description })
    .eq("id", worldId);
}

export async function readWorldNoteOutsideModule(noteId: string) {
  return getSupabaseClient()
    .from(WORLD_NOTE_CONTENTS_TABLE)
    .select("content")
    .eq("note_id", noteId);
}

export async function readWorldDescriptionOutsideModule(worldId: string) {
  return getSupabaseClient()
    .from("worlds")
    .select("id, description")
    .eq("id", worldId);
}
