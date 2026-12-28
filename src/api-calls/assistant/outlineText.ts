import * as Y from "yjs";

import {
  readNoteTextFromDoc,
  replaceNoteTextInDoc,
} from "api-calls/notes/noteText";

/**
 * The campaign outline's plain-text edge for a live document. The
 * conversion itself is the shared note conversion in
 * `api-calls/notes/noteText` (generalised to every note kind by ticket
 * #425), and Apply and Undo write through the Note document module
 * (ticket #431), so the byte-level conversions have no outline names
 * of their own any more (ticket #474): callers and tests use the note
 * text module directly. These two names stay for the outline document
 * helpers that read and replace the text inside a document tests
 * already hold open.
 */

/** The outline text held by a (possibly live) document. */
export function readOutlineFromDoc(doc: Y.Doc): string {
  return readNoteTextFromDoc(doc);
}

/**
 * Replaces the outline text inside a document in one transaction, so a
 * live document (synced with the note server) sends it as one update.
 */
export function replaceOutlineInDoc(doc: Y.Doc, text: string): void {
  replaceNoteTextInDoc(doc, text);
}
