import { getSupabaseClient } from "config/supabase.config";
import {
  PLAYSET_LOCATION_COLUMNS,
  PLAYSET_LOCATION_GM_DETAILS_COLUMNS,
  PLAYSET_LOCATION_GM_DETAILS_TABLE,
  PLAYSET_LOCATIONS_TABLE,
  PLAYSET_NOTE_COLUMNS,
  PLAYSET_NOTE_CONTENTS_TABLE,
  PLAYSET_NOTE_CONTENT_COLUMNS,
  PLAYSET_NOTES_TABLE,
  readPlaysetLocationGMDetailsRow,
  readPlaysetLocationRow,
  readPlaysetNoteContentRow,
  readPlaysetNoteRow,
  type PlaysetLocationGMDetailsTableRow,
  type PlaysetLocationTableRow,
  type PlaysetLocationView,
  type PlaysetNoteTableRow,
} from "./_getRef";

/**
 * Every location of one playset (#363), oldest first, each with its GM
 * details and its public and GM-only notes with their saved content --
 * everything the creator's Locations section shows. Row-level security
 * is creator-only, so any other signed-in user reads an empty list. A
 * failed read rejects: callers must not mistake a failure for no
 * locations.
 */
export async function listPlaysetLocations(params: {
  playsetId: string;
}): Promise<PlaysetLocationView[]> {
  const client = getSupabaseClient();
  const { data: locationData, error: locationError } = await client
    .from(PLAYSET_LOCATIONS_TABLE)
    .select(PLAYSET_LOCATION_COLUMNS)
    .eq("playset_id", params.playsetId)
    .order("created_at", { ascending: true });
  if (locationError) {
    throw new Error(`playset_locations request failed: ${locationError.message}`);
  }
  const locations = (locationData ?? [])
    .map(readPlaysetLocationRow)
    .filter((row): row is PlaysetLocationTableRow => row !== undefined);
  if (locations.length === 0) {
    return [];
  }
  const locationIds = locations.map((location) => location.id);

  const { data: gmData, error: gmError } = await client
    .from(PLAYSET_LOCATION_GM_DETAILS_TABLE)
    .select(PLAYSET_LOCATION_GM_DETAILS_COLUMNS)
    .in("location_id", locationIds);
  if (gmError) {
    throw new Error(
      `playset_location_gm_details request failed: ${gmError.message}`
    );
  }
  const gmDetailsByLocation = new Map(
    (gmData ?? [])
      .map(readPlaysetLocationGMDetailsRow)
      .filter(
        (row): row is PlaysetLocationGMDetailsTableRow => row !== undefined
      )
      .map((row) => [row.location_id, row])
  );

  const { data: noteData, error: noteError } = await client
    .from(PLAYSET_NOTES_TABLE)
    .select(PLAYSET_NOTE_COLUMNS)
    .eq("playset_id", params.playsetId)
    .in("location_id", locationIds);
  if (noteError) {
    throw new Error(`playset_notes request failed: ${noteError.message}`);
  }
  const notes = (noteData ?? [])
    .map(readPlaysetNoteRow)
    .filter((row): row is PlaysetNoteTableRow => row !== undefined);

  const contentsByNote = new Map<string, string | null>();
  if (notes.length > 0) {
    const { data: contentData, error: contentError } = await client
      .from(PLAYSET_NOTE_CONTENTS_TABLE)
      .select(PLAYSET_NOTE_CONTENT_COLUMNS)
      .in(
        "note_id",
        notes.map((note) => note.id)
      );
    if (contentError) {
      throw new Error(
        `playset_note_contents request failed: ${contentError.message}`
      );
    }
    for (const row of (contentData ?? []).map(readPlaysetNoteContentRow)) {
      if (row) {
        contentsByNote.set(row.note_id, row.content);
      }
    }
  }

  return locations.map((location) => {
    const view: PlaysetLocationView = {
      location,
      gmDetails: gmDetailsByLocation.get(location.id),
      publicNote: undefined,
      gmOnlyNote: undefined,
    };
    for (const note of notes) {
      if (note.location_id !== location.id) {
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
