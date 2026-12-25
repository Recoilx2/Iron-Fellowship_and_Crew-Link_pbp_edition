import { HocuspocusProvider } from "@hocuspocus/provider";
import * as Y from "yjs";

import { getSupabaseClient } from "config/supabase.config";
import {
  getCampaignNoteDocumentName,
  getCharacterNoteDocumentName,
  getHocuspocusToken,
  getHocuspocusUrl,
  getPlaysetNoteDocumentName,
  getWorldDescriptionDocumentName,
  getWorldNoteDocumentName,
} from "config/hocuspocus.config";
import {
  logError,
  mintErrorReference,
  rememberReference,
} from "functions/errorReference";
import type { Unsubscribe } from "api-calls/helpers.type";
import {
  CAMPAIGN_NOTE_CONTENTS_TABLE,
  CHARACTER_NOTE_CONTENTS_TABLE,
} from "./_getRef";
import { listenToNoteContent } from "./listenToNoteContent";
import { decodeNoteContent, encodeNoteContent } from "./noteContent";
import {
  appendNoteTextInDoc,
  decodeNoteBytes,
  readNoteTextFromDoc,
  replaceNoteTextInDoc,
} from "./noteText";
import { WORLDS_TABLE } from "api-calls/world/_getRef";
import {
  listenToWorldNoteContent,
  WORLD_NOTE_CONTENTS_TABLE,
} from "api-calls/world/worldNotes";
import { listenToWorld } from "api-calls/world/listenToWorld";
import { PLAYSET_NOTE_CONTENTS_TABLE } from "api-calls/playsets/_getRef";

/**
 * The Note document module (ticket #425): the one place in the browser
 * that reads and writes a note's text — character notes, campaign notes,
 * world item notes and the world description — through the note server.
 * Playset notes (#363) join it as saved-copy reads, plus saved-copy
 * writes for content that arrives whole (#386 import), until the note
 * server learns their scope.
 *
 * A write opens a short session on the note server as one more
 * collaborator, applies the change, waits until the server has it, and
 * closes, so a note someone has open receives the change live and the
 * server persists it itself. Writes never touch the saved copy (the
 * contents rows, or the world row's description column): when the note
 * server cannot be reached a write fails with a generic message plus a
 * correlation id instead. A single read tries a short session first and
 * falls back to the saved copy when it cannot connect within a few
 * seconds. Bulk reads and the saved-copy follower read saved copies
 * directly inside this module and never open sessions, so exports stay
 * as fast as before and editors can seed from the last saved bytes.
 *
 * Plain text is only for read, replace and add; bulk reads return saved
 * Yjs bytes for callers to convert themselves. The editor keeps its own
 * live connection; this module serves every other reader and writer.
 *
 * The note server persists a document to its saved copy with a delay of
 * up to 10 seconds, so a saved-copy read may see text that old — the GM
 * assistant, which reads saved copies on the server, may too.
 */

export type NoteKind =
  | "character"
  | "campaign"
  | "world"
  | "worldDescription"
  | "playset";

/** A named note: its kind, and its id (the world id for a world description). */
export interface NoteRef {
  kind: NoteKind;
  id: string;
}

function noteRef(kind: NoteKind, id: string): NoteRef {
  if (!id || id.trim().length === 0) {
    throw new Error("A note id is required to name a note document.");
  }
  return { kind, id };
}

export function characterNoteRef(noteId: string): NoteRef {
  return noteRef("character", noteId);
}

export function campaignNoteRef(noteId: string): NoteRef {
  return noteRef("campaign", noteId);
}

export function worldNoteRef(noteId: string): NoteRef {
  return noteRef("world", noteId);
}

/**
 * Names a playset note (#363). Playset notes are saved-copy reads
 * and writes only for now: their content arrives through the builder
 * or import (#386) and the note server has no playset-notes scope
 * yet, so no session is opened on these refs -- bulk saved reads and
 * writeSavedBytes are their entry points, and a session read would
 * fall back to the saved copy.
 */
export function playsetNoteRef(noteId: string): NoteRef {
  return noteRef("playset", noteId);
}

/** Names a world's description by the world id. */
export function worldDescriptionRef(worldId: string): NoteRef {
  return noteRef("worldDescription", worldId);
}

/** The note server document name for a named note. */
export function noteDocumentName(ref: NoteRef): string {
  switch (ref.kind) {
    case "character":
      return getCharacterNoteDocumentName(ref.id);
    case "campaign":
      return getCampaignNoteDocumentName(ref.id);
    case "world":
      return getWorldNoteDocumentName(ref.id);
    case "playset":
      return getPlaysetNoteDocumentName(ref.id);
    case "worldDescription":
      return getWorldDescriptionDocumentName(ref.id);
  }
}

export interface FollowSavedNoteOptions {
  /**
   * The campaign whose shared topic carries a campaign note's saved-copy
   * changes (and, for GMs, its GM topic). World notes find their
   * campaigns themselves; character notes and world descriptions follow
   * their rows directly.
   */
  campaignId?: string;
  /** Join the campaign GM topic too, for GM-only saved copies. */
  isGM?: boolean;
}

export type SavedBytesListener = (bytes: Uint8Array | undefined) => void;

/**
 * One implementation behind the Note document interface: the note-server
 * session store the app uses, or an in-memory document for tests.
 */
export interface NoteDocumentStore {
  /** The note's text now: session first, saved copy when it cannot connect. */
  readText(ref: NoteRef): Promise<string>;
  /** Replaces the note's text through the note server; fails cleanly when it cannot be reached. */
  replaceText(ref: NoteRef, text: string): Promise<void>;
  /** Appends a paragraph of text, keeping the existing text. */
  addText(ref: NoteRef, text: string): Promise<void>;
  /**
   * Every listed note's saved Yjs bytes (keyed by document name, null
   * where nothing is saved), read straight from the saved copies without
   * opening sessions.
   */
  readSavedBytes(
    refs: NoteRef[]
  ): Promise<Map<string, Uint8Array | null>>;
  /**
   * Writes a note's saved Yjs bytes straight to its saved copy. This
   * is for content that arrives whole outside a session — a playset
   * import (#386) seeding the imported notes' saved copies, the one
   * place browser code may write a contents table (#430). It is not
   * a substitute for a session write on a note the server carries:
   * the server's copy would overwrite it. A kind with no contents
   * table (a world description) fails.
   */
  writeSavedBytes(ref: NoteRef, bytes: Uint8Array): Promise<void>;
  /**
   * Follows a note's saved copy: its saved Yjs bytes now and whenever
   * they change. Callers seed an editor from these before it syncs.
   */
  followSavedBytes(
    ref: NoteRef,
    onBytes: SavedBytesListener,
    onError: (error: unknown) => void,
    options?: FollowSavedNoteOptions
  ): Unsubscribe;
}

/**
 * The module's generic write-failure error: a plain message plus a
 * correlation id, with the cause logged under the same id. Session
 * callers that open a session directly (outline Apply and Undo) route
 * their session failures through here (ticket #469) so they show the
 * same message as every other note write. The id is remembered on the
 * error, so a surrounding API wrapper shows the same one.
 */
export function noteSaveFailed(cause: unknown): Error {
  const ref = mintErrorReference();
  const error = new Error(`Couldn't save the note. Try again. (ref: ${ref})`);
  rememberReference(error, ref);
  logError(`Could not save the note (ref: ${ref})`, cause);
  return error;
}

/**
 * A short editing session on one note through the note server (ticket
 * #147). Generalises the campaign outline's session: going through the
 * server as one more collaborator means every open editor receives the
 * change live and the server persists it itself, instead of a direct
 * saved-copy write being silently overwritten by the server's copy.
 */
export interface NoteDocumentSession {
  /** The note text as the note server holds it right now. */
  text(): string;
  /** Replaces the note text; resolves once the server has it. */
  replace(text: string): Promise<void>;
  close(): void;
}

export interface OpenNoteSessionOptions {
  /** How long to wait for the note server to answer (sync, then ack). */
  timeoutMs?: number;
  /** Refuse a read-only connection; reads may use one. Defaults to true. */
  writable?: boolean;
}

const WRITE_TIMEOUT_MS = 15000;
const READ_TIMEOUT_MS = 3000;

export async function openNoteDocumentSession(
  ref: NoteRef,
  options: OpenNoteSessionOptions = {}
): Promise<NoteDocumentSession> {
  const timeoutMs = options.timeoutMs ?? WRITE_TIMEOUT_MS;
  const writable = options.writable ?? true;
  const doc = new Y.Doc();
  let onAcknowledged: (() => void) | null = null;
  let onSynced: (() => void) | null = null;
  let onRefused: ((reason: string) => void) | null = null;

  const provider = new HocuspocusProvider({
    url: getHocuspocusUrl(),
    name: noteDocumentName(ref),
    document: doc,
    token: getHocuspocusToken,
    // Invisible to co-editors: no cursor or presence for this short session.
    awareness: null,
    onSynced: () => {
      if (writable && provider.authorizedScope === "readonly") {
        onRefused?.("read-only access");
        return;
      }
      onSynced?.();
    },
    onUnsyncedChanges: ({ number }) => {
      if (number === 0) onAcknowledged?.();
    },
    onAuthenticationFailed: ({ reason }) =>
      onRefused?.(reason ?? "not authorized"),
  });

  const close = (): void => {
    try {
      provider.destroy();
      doc.destroy();
    } catch {
      // Already closed.
    }
  };

  const waitFor = (
    arm: (done: () => void, fail: (reason: string) => void) => void,
    what: string
  ): Promise<void> =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`The note server did not ${what} in time.`)),
        timeoutMs
      );
      arm(
        () => {
          clearTimeout(timer);
          resolve();
        },
        (reason) => {
          clearTimeout(timer);
          reject(new Error(`The note server refused the note: ${reason}`));
        }
      );
    });

  try {
    await waitFor(
      (done, fail) => {
        onSynced = done;
        onRefused = fail;
      },
      "sync the note"
    );
  } catch (error) {
    close();
    throw error;
  }

  return {
    text: () => readNoteTextFromDoc(doc),
    replace: async (text) => {
      replaceNoteTextInDoc(doc, text);
      if (!provider.hasUnsyncedChanges) {
        return;
      }
      await waitFor(
        (done) => {
          onAcknowledged = done;
          if (!provider.hasUnsyncedChanges) done();
        },
        "confirm the note change"
      );
    },
    close,
  };
}

/** Opens a session, giving up after the limit and closing a late session. */
async function openSessionWithLimit(
  open: () => Promise<NoteDocumentSession>,
  timeoutMs: number
): Promise<NoteDocumentSession> {
  let lostRace = false;
  const opening = open();
  opening.then(
    (session) => {
      if (lostRace) session.close();
    },
    () => {}
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error("The note server did not answer in time.")),
      timeoutMs
    );
  });
  try {
    return await Promise.race([opening, limit]);
  } catch (error) {
    lostRace = true;
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

const CONTENTS_TABLE_BY_KIND: Partial<Record<NoteKind, string>> = {
  character: CHARACTER_NOTE_CONTENTS_TABLE,
  campaign: CAMPAIGN_NOTE_CONTENTS_TABLE,
  world: WORLD_NOTE_CONTENTS_TABLE,
  playset: PLAYSET_NOTE_CONTENTS_TABLE,
};

function decodeSavedContent(content: string | null): Uint8Array | null {
  if (!content) {
    return null;
  }
  try {
    return decodeNoteContent(content);
  } catch {
    return null;
  }
}

/**
 * The seed bytes for a world row's saved description (ticket #469): the
 * world row carries the description's saved copy as base64, and this
 * module is the one place that decodes that column, so the world row
 * mapping hands its saved description here instead of decoding it
 * itself. A missing or undecodable saved copy seeds nothing.
 */
export function worldDescriptionSeedBytes(
  savedDescription: string | null
): Uint8Array | undefined {
  return decodeSavedContent(savedDescription) ?? undefined;
}

/**
 * Reads saved copies straight from their tables: the note contents rows
 * for note kinds, the world row's description column for a world
 * description. This module is the one place that names those tables for
 * notes; every other caller goes through here.
 */
async function readSavedBytesFromTables(
  refs: NoteRef[]
): Promise<Map<string, Uint8Array | null>> {
  const result = new Map<string, Uint8Array | null>();
  for (const ref of refs) {
    result.set(noteDocumentName(ref), null);
  }
  if (refs.length === 0) {
    return result;
  }
  const client = getSupabaseClient();

  const idsByKind = new Map<NoteKind, string[]>();
  for (const ref of refs) {
    const ids = idsByKind.get(ref.kind) ?? [];
    if (!ids.includes(ref.id)) ids.push(ref.id);
    idsByKind.set(ref.kind, ids);
  }

  for (const [kind, table] of Object.entries(CONTENTS_TABLE_BY_KIND)) {
    const ids = idsByKind.get(kind as NoteKind);
    if (!ids || ids.length === 0) continue;
    const { data, error } = await client
      .from(table)
      .select("note_id, content")
      .in("note_id", ids);
    if (error) {
      throw error;
    }
    for (const row of (data ?? []) as Array<{
      note_id: string;
      content: string | null;
    }>) {
      result.set(
        noteDocumentName({ kind: kind as NoteKind, id: row.note_id }),
        decodeSavedContent(row.content)
      );
    }
  }

  const worldIds = idsByKind.get("worldDescription");
  if (worldIds && worldIds.length > 0) {
    const { data, error } = await client
      .from(WORLDS_TABLE)
      .select("id, description")
      .in("id", worldIds);
    if (error) {
      throw error;
    }
    for (const row of (data ?? []) as Array<{
      id: string;
      description: string | null;
    }>) {
      result.set(
        noteDocumentName({ kind: "worldDescription", id: row.id }),
        decodeSavedContent(row.description)
      );
    }
  }

  return result;
}

/**
 * Writes one note's saved bytes to its contents row, the write twin
 * of readSavedBytesFromTables (#386). A kind with no contents table
 * (a world description, whose saved copy is its world row) fails.
 */
async function writeSavedBytesToTable(
  ref: NoteRef,
  bytes: Uint8Array
): Promise<void> {
  const table = CONTENTS_TABLE_BY_KIND[ref.kind];
  if (!table) {
    throw new Error("This note has no saved copy to write.");
  }
  const { error } = await getSupabaseClient()
    .from(table)
    .upsert(
      { note_id: ref.id, content: encodeNoteContent(bytes) },
      { onConflict: "note_id" }
    );
  if (error) {
    throw error;
  }
}

function followSavedBytesFromTables(
  ref: NoteRef,
  onBytes: SavedBytesListener,
  onError: (error: unknown) => void,
  options?: FollowSavedNoteOptions
): Unsubscribe {
  const isGM = options?.isGM ?? false;
  switch (ref.kind) {
    case "character":
      return listenToNoteContent(
        undefined,
        true,
        ref.id,
        onBytes,
        onError
      );
    case "campaign":
      return listenToNoteContent(
        options?.campaignId,
        false,
        ref.id,
        onBytes,
        onError,
        isGM
      );
    case "world":
      return listenToWorldNoteContent(ref.id, onBytes, onError, isGM);
    case "worldDescription":
      return listenToWorld(
        ref.id,
        (world) => onBytes(world?.worldDescription),
        onError,
        isGM
      );
    case "playset": {
      // No live topic carries playset saved copies yet (#363): emit
      // the saved bytes once.
      readSavedBytesFromTables([ref])
        .then((saved) =>
          onBytes(saved.get(noteDocumentName(ref)) ?? undefined)
        )
        .catch(onError);
      return () => {};
    }
  }
}

export interface SessionNoteDocumentDeps {
  /** The note-server boundary; defaults to a short Hocuspocus session. */
  openSession?: (
    ref: NoteRef,
    options: OpenNoteSessionOptions
  ) => Promise<NoteDocumentSession>;
  /** Session limit for a single read before the saved-copy fallback. */
  readTimeoutMs?: number;
  /** Session limit for a write's sync and acknowledgement. */
  writeTimeoutMs?: number;
}

/** The app's Note document store: short note-server sessions, saved-copy reads behind it. */
export function createSessionNoteDocumentStore(
  deps: SessionNoteDocumentDeps = {}
): NoteDocumentStore {
  const openSession =
    deps.openSession ??
    ((ref: NoteRef, options: OpenNoteSessionOptions) =>
      openNoteDocumentSession(ref, options));
  const readTimeoutMs = deps.readTimeoutMs ?? READ_TIMEOUT_MS;
  const writeTimeoutMs = deps.writeTimeoutMs ?? WRITE_TIMEOUT_MS;

  const withWriteSession = async (
    ref: NoteRef,
    act: (session: NoteDocumentSession) => Promise<void>
  ): Promise<void> => {
    let session: NoteDocumentSession | undefined;
    try {
      session = await openSessionWithLimit(
        () =>
          openSession(ref, { timeoutMs: writeTimeoutMs, writable: true }),
        writeTimeoutMs
      );
      await act(session);
    } catch (error) {
      throw noteSaveFailed(error);
    } finally {
      session?.close();
    }
  };

  return {
    readText: async (ref) => {
      try {
        const session = await openSessionWithLimit(
          () =>
            openSession(ref, { timeoutMs: readTimeoutMs, writable: false }),
          readTimeoutMs
        );
        try {
          return session.text();
        } finally {
          session.close();
        }
      } catch {
        const saved = await readSavedBytesFromTables([ref]);
        const bytes = saved.get(noteDocumentName(ref));
        return bytes ? decodeNoteBytes(bytes) : "";
      }
    },
    replaceText: (ref, text) =>
      withWriteSession(ref, (session) => session.replace(text)),
    addText: (ref, text) =>
      withWriteSession(ref, async (session) => {
        const current = session.text();
        await session.replace(current ? `${current}\n${text}` : text);
      }),
    readSavedBytes: (refs) => readSavedBytesFromTables(refs),
    writeSavedBytes: (ref, bytes) => writeSavedBytesToTable(ref, bytes),
    followSavedBytes: (ref, onBytes, onError, options) =>
      followSavedBytesFromTables(ref, onBytes, onError, options),
  };
}

export interface InMemoryNoteSeed {
  ref: NoteRef;
  text: string;
}

export interface InMemoryNoteDocumentOptions {
  /**
   * Whether the stand-in note server answers at all. When false, writes
   * fail with the generic save message and reads fall back to the saved
   * copy, exactly as the session store behaves with the server down.
   */
  reachable?: boolean;
}

/**
 * An in-memory Note document for tests: one live document and one saved
 * copy per named note, seeded with plain text. A successful write
 * updates both (the real server persists its copy on its own delay) and
 * saved-copy followers see the new bytes.
 */
export function createInMemoryNoteDocumentStore(
  seed: Iterable<InMemoryNoteSeed> = [],
  options: InMemoryNoteDocumentOptions = {}
): NoteDocumentStore {
  const reachable = options.reachable ?? true;
  const docs = new Map<string, Y.Doc>();
  const saved = new Map<string, Uint8Array>();
  const followers = new Map<string, Set<SavedBytesListener>>();

  const docFor = (ref: NoteRef): Y.Doc => {
    const name = noteDocumentName(ref);
    let doc = docs.get(name);
    if (!doc) {
      doc = new Y.Doc();
      docs.set(name, doc);
    }
    return doc;
  };

  const persist = (ref: NoteRef): void => {
    const name = noteDocumentName(ref);
    saved.set(name, Y.encodeStateAsUpdate(docFor(ref)));
    const listeners = followers.get(name);
    if (!listeners) return;
    const bytes = saved.get(name);
    for (const listener of [...listeners]) {
      listener(bytes ? new Uint8Array(bytes) : undefined);
    }
  };

  for (const { ref, text } of seed) {
    replaceNoteTextInDoc(docFor(ref), text);
    saved.set(noteDocumentName(ref), Y.encodeStateAsUpdate(docFor(ref)));
  }

  const write = (ref: NoteRef, mutate: (doc: Y.Doc) => void): void => {
    if (!reachable) {
      throw noteSaveFailed(new Error("The note server is unreachable."));
    }
    mutate(docFor(ref));
    persist(ref);
  };

  return {
    readText: async (ref) => {
      if (reachable) {
        return readNoteTextFromDoc(docFor(ref));
      }
      const bytes = saved.get(noteDocumentName(ref));
      return bytes ? decodeNoteBytes(bytes) : "";
    },
    replaceText: async (ref, text) => {
      write(ref, (doc) => replaceNoteTextInDoc(doc, text));
    },
    addText: async (ref, text) => {
      write(ref, (doc) => appendNoteTextInDoc(doc, text));
    },
    readSavedBytes: async (refs) => {
      const result = new Map<string, Uint8Array | null>();
      for (const ref of refs) {
        const bytes = saved.get(noteDocumentName(ref));
        result.set(
          noteDocumentName(ref),
          bytes ? new Uint8Array(bytes) : null
        );
      }
      return result;
    },
    writeSavedBytes: async (ref, bytes) => {
      const name = noteDocumentName(ref);
      saved.set(name, new Uint8Array(bytes));
      const listeners = followers.get(name);
      if (!listeners) return;
      const written = saved.get(name);
      for (const listener of [...listeners]) {
        listener(written ? new Uint8Array(written) : undefined);
      }
    },
    followSavedBytes: (ref, onBytes) => {
      const name = noteDocumentName(ref);
      const listeners = followers.get(name) ?? new Set<SavedBytesListener>();
      listeners.add(onBytes);
      followers.set(name, listeners);
      const bytes = saved.get(name);
      onBytes(bytes ? new Uint8Array(bytes) : undefined);
      return () => {
        listeners.delete(onBytes);
      };
    },
  };
}

/** The app's Note document store, over short note-server sessions. */
export const noteDocumentStore: NoteDocumentStore =
  createSessionNoteDocumentStore();
