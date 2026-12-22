import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import {
  noteDocumentName,
  noteDocumentStore,
  playsetNoteRef,
} from "api-calls/notes/noteDocument";
import { deletePlaysetItemImageFolder } from "./playsetImages";
import {
  PLAYSET_NOTE_COLUMNS,
  PLAYSET_NOTES_TABLE,
  readPlaysetNoteRow,
  type PlaysetNoteTableRow,
} from "./_getRef";

/**
 * The shared body behind the playset item kinds' API calls (#363
 * locations, #364 NPCs, #365 lore; plot steps #367 and random tables
 * #366 stand alone, having no notes or separate GM details row):
 * create, update, delete-with-images, GM details (where the kind has
 * them), ensure-notes and list-with-notes differ only in their table,
 * columns, row reader, input mapper and messages. Each kind's own
 * module stays a thin wrapper passing those.
 */

export interface PlaysetItemKind<Input, Row> {
  table: string;
  columns: string;
  inputToColumns: (input: Input) => Record<string, unknown>;
  readRow: (value: unknown) => Row | undefined;
  /** e.g. "playset location" — used in the name/empty-update errors. */
  label: string;
  /** e.g. "Failed to create playset location." */
  createFailure: string;
  updateFailure: string;
}

interface NamedInput {
  name?: string;
}

/** Adds one item of a playset kind to a playset the caller created. */
export function createPlaysetItem<Input extends NamedInput, Row>(
  kind: PlaysetItemKind<Input, Row>
) {
  return createApiFunction<{ playsetId: string } & Input, Row>(
    async (params) => {
      const { playsetId, ...input } = params;
      const name = input.name?.trim() ?? "";
      if (!name) {
        throw new Error(`A ${kind.label} needs a name.`);
      }
      const columns = kind.inputToColumns(
        ({ ...input, name } as unknown) as Input
      );
      const { data, error } = await getSupabaseClient()
        .from(kind.table)
        .insert({ playset_id: playsetId, ...columns })
        .select(kind.columns)
        .single();
      if (error) {
        throw error;
      }
      const row = kind.readRow(data);
      if (!row) {
        throw new Error(kind.createFailure);
      }
      return row;
    },
    kind.createFailure
  );
}

/** Updates one item of a playset kind, sending only the fields given. */
export function updatePlaysetItem<Params, Input extends NamedInput, Row>(
  kind: PlaysetItemKind<Input, Row>,
  idOf: (params: Params) => string,
  inputOf: (params: Params) => Input
) {
  return createApiFunction<Params, Row>(async (params) => {
    const input = { ...inputOf(params) };
    if (input.name !== undefined) {
      const name = input.name.trim();
      if (!name) {
        throw new Error(`A ${kind.label} needs a name.`);
      }
      input.name = name;
    }
    const columns = kind.inputToColumns(input);
    if (Object.keys(columns).length === 0) {
      throw new Error(`Nothing to update on the ${kind.label}.`);
    }
    const { data, error } = await getSupabaseClient()
      .from(kind.table)
      .update(columns)
      .eq("id", idOf(params))
      .select(kind.columns)
      .single();
    if (error) {
      throw error;
    }
    const row = kind.readRow(data);
    if (!row) {
      throw new Error(kind.updateFailure);
    }
    return row;
  }, kind.updateFailure);
}

/**
 * Deletes one item of a playset kind. Its stored images go first:
 * when that removal fails the row is left standing. Its GM details,
 * notes and note contents go with the row through cascade deletes.
 */
export function deletePlaysetItem<Params>(
  table: string,
  idOf: (params: Params) => string,
  notFoundMessage: string,
  failure: string
) {
  return createApiFunction<Params, void>(async (params) => {
    const client = getSupabaseClient();
    const id = idOf(params);
    const { data: parent, error: parentError } = await client
      .from(table)
      .select("playset_id")
      .eq("id", id)
      .maybeSingle();
    if (parentError) {
      throw parentError;
    }
    if (parent?.playset_id) {
      await deletePlaysetItemImageFolder(parent.playset_id, id);
    }
    const { data, error } = await client
      .from(table)
      .delete()
      .eq("id", id)
      .select("id");
    if (error) {
      throw error;
    }
    if (!data || data.length === 0) {
      throw new Error(notFoundMessage);
    }
  }, failure);
}

/** Writes one item kind's GM details, creating its row on first write. */
export function setPlaysetItemGMDetails<Params, Input, Row>(
  config: {
    table: string;
    columns: string;
    idColumn: string;
    inputToColumns: (input: Input) => Record<string, unknown>;
    readRow: (value: unknown) => Row | undefined;
    failure: string;
  },
  idOf: (params: Params) => string,
  inputOf: (params: Params) => Input
) {
  return createApiFunction<Params, Row>(async (params) => {
    const columns = config.inputToColumns(inputOf(params));
    const { data, error } = await getSupabaseClient()
      .from(config.table)
      .upsert(
        { [config.idColumn]: idOf(params), ...columns },
        { onConflict: config.idColumn }
      )
      .select(config.columns)
      .single();
    if (error) {
      throw error;
    }
    const row = config.readRow(data);
    if (!row) {
      throw new Error(config.failure);
    }
    return row;
  }, config.failure);
}

async function getPlaysetItemNoteIds(
  parentColumn: string,
  itemId: string
): Promise<{ publicNoteId?: string; gmNoteId?: string }> {
  const { data, error } = await getSupabaseClient()
    .from(PLAYSET_NOTES_TABLE)
    .select("id, gm_only")
    .eq(parentColumn, itemId);
  if (error) {
    throw error;
  }
  const rows = (data ?? []) as Array<{ id: string; gm_only: boolean }>;
  return {
    publicNoteId: rows.find((row) => !row.gm_only)?.id,
    gmNoteId: rows.find((row) => row.gm_only)?.id,
  };
}

/**
 * Creates the missing note rows for one playset item, so its public
 * and GM-only notes always have a row to hold content. Row-level
 * security allows the inserts only for the playset's creator. A
 * concurrent creator may win the race for a side; that side then
 * resolves to the row that landed.
 */
export async function ensurePlaysetItemNotes(params: {
  playsetId: string;
  parentColumn: string;
  itemId: string;
}): Promise<{ publicNoteId: string; gmNoteId: string }> {
  const { playsetId, parentColumn, itemId } = params;
  const existing = await getPlaysetItemNoteIds(parentColumn, itemId);
  if (existing.publicNoteId && existing.gmNoteId) {
    return {
      publicNoteId: existing.publicNoteId,
      gmNoteId: existing.gmNoteId,
    };
  }
  const client = getSupabaseClient();
  // The id is generated here, as world notes do, so the insert needs
  // no RETURNING clause and cannot lose a race for the side silently.
  const insertNote = async (gmOnly: boolean): Promise<string> => {
    const id = crypto.randomUUID();
    const { error } = await client.from(PLAYSET_NOTES_TABLE).insert({
      id,
      playset_id: playsetId,
      [parentColumn]: itemId,
      gm_only: gmOnly,
    });
    if (error) {
      throw error;
    }
    return id;
  };
  const getOrInsert = async (
    known: string | undefined,
    gmOnly: boolean
  ): Promise<string> => {
    if (known) return known;
    try {
      return await insertNote(gmOnly);
    } catch {
      const reread = await getPlaysetItemNoteIds(parentColumn, itemId);
      const found = gmOnly ? reread.gmNoteId : reread.publicNoteId;
      if (!found) throw new Error("Failed to create playset note.");
      return found;
    }
  };
  const [publicNoteId, gmNoteId] = await Promise.all([
    getOrInsert(existing.publicNoteId, false),
    getOrInsert(existing.gmNoteId, true),
  ]);
  return { publicNoteId, gmNoteId };
}

/** One item with its GM details and notes, as a list call assembles it. */
export interface PlaysetItemListEntry<Row, GMRow> {
  item: Row;
  gmDetails: GMRow | undefined;
  publicNote: { note: PlaysetNoteTableRow; content: Uint8Array | null } | undefined;
  gmOnlyNote: { note: PlaysetNoteTableRow; content: Uint8Array | null } | undefined;
}

/**
 * Every item of one playset kind, oldest first, each with its GM
 * details and its public and GM-only notes with their saved content.
 * Row-level security is creator-only, so any other signed-in user
 * reads an empty list. A failed read rejects: callers must not
 * mistake a failure for no items.
 */
export async function listPlaysetItems<Row extends { id: string }, GMRow>(
  config: {
    playsetId: string;
    table: string;
    columns: string;
    readRow: (value: unknown) => Row | undefined;
    /** GM details table, when this kind has one (lore does not). */
    gmTable?: string;
    gmColumns?: string;
    gmIdColumn?: string;
    readGMRow?: (value: unknown) => GMRow | undefined;
    gmParentId?: (row: GMRow) => string;
    /** Notes column naming the item: "location_id", "npc_id" or "lore_id". */
    parentColumn: string;
    noteParentId: (note: PlaysetNoteTableRow) => string | null;
  }
): Promise<Array<PlaysetItemListEntry<Row, GMRow>>> {
  const client = getSupabaseClient();
  const { data: itemData, error: itemError } = await client
    .from(config.table)
    .select(config.columns)
    .eq("playset_id", config.playsetId)
    .order("created_at", { ascending: true });
  if (itemError) {
    throw new Error(`${config.table} request failed: ${itemError.message}`);
  }
  const items = (itemData ?? [])
    .map(config.readRow)
    .filter((row): row is Row => row !== undefined);
  if (items.length === 0) {
    return [];
  }
  const itemIds = items.map((item) => item.id);

  const gmDetailsByItem = new Map<string, GMRow>();
  if (
    config.gmTable &&
    config.gmColumns &&
    config.gmIdColumn &&
    config.readGMRow &&
    config.gmParentId
  ) {
    const { data: gmData, error: gmError } = await client
      .from(config.gmTable)
      .select(config.gmColumns)
      .in(config.gmIdColumn, itemIds);
    if (gmError) {
      throw new Error(`${config.gmTable} request failed: ${gmError.message}`);
    }
    for (const row of (gmData ?? [])
      .map(config.readGMRow)
      .filter((row): row is GMRow => row !== undefined)) {
      gmDetailsByItem.set(config.gmParentId(row), row);
    }
  }

  const { data: noteData, error: noteError } = await client
    .from(PLAYSET_NOTES_TABLE)
    .select(PLAYSET_NOTE_COLUMNS)
    .eq("playset_id", config.playsetId)
    .in(config.parentColumn, itemIds);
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

  return items.map((item) => {
    const entry: PlaysetItemListEntry<Row, GMRow> = {
      item,
      gmDetails: gmDetailsByItem.get(item.id),
      publicNote: undefined,
      gmOnlyNote: undefined,
    };
    for (const note of notes) {
      if (config.noteParentId(note) !== item.id) {
        continue;
      }
      const noteView = {
        note,
        content: contentsByNote.get(note.id) ?? null,
      };
      if (note.gm_only) {
        entry.gmOnlyNote = noteView;
      } else {
        entry.publicNote = noteView;
      }
    }
    return entry;
  });
}
