import { getSupabaseClient } from "config/supabase.config";
import {
  noteDocumentName,
  noteDocumentStore,
  playsetNoteRef,
} from "api-calls/notes/noteDocument";
import {
  PLAYSET_LOCATION_COLUMNS,
  PLAYSET_LOCATION_GM_DETAILS_COLUMNS,
  PLAYSET_LOCATION_GM_DETAILS_TABLE,
  PLAYSET_LOCATIONS_TABLE,
  PLAYSET_NOTE_COLUMNS,
  PLAYSET_NOTES_TABLE,
  readPlaysetLocationGMDetailsRow,
  readPlaysetLocationRow,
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
