import * as Y from "yjs";

import {
  decodeNoteBytes,
  decodeNoteText,
  encodeNoteText,
  readNoteTextFromDoc,
  replaceNoteBytes,
  replaceNoteTextInDoc,
} from "api-calls/notes/noteText";

/**
 * The campaign outline's plain-text edge. The conversion itself is the
 * shared note conversion in `api-calls/notes/noteText` (generalised to
 * every note kind by ticket #425); these outline names stay for the
 * outline's existing callers until Apply and Undo move onto the Note
 * document module (ticket #431).
 */

export function encodeOutlineText(text: string): string {
  return encodeNoteText(text);
}

/** The outline text held by a (possibly live) document. */
export function readOutlineFromDoc(doc: Y.Doc): string {
  return readNoteTextFromDoc(doc);
}

export function decodeOutlineBytes(bytes: Uint8Array): string {
  return decodeNoteBytes(bytes);
}

export function decodeOutlineContent(
  content: string | null | undefined
): string {
  return decodeNoteText(content);
}

/**
 * Returns fresh note-server bytes with the outline text replaced. Kept
 * for tests and for building fixtures; Apply and Undo use the
 * live-document path.
 */
export function replaceOutlineContent(
  bytes: Uint8Array | null | undefined,
  text: string
): Uint8Array {
  return replaceNoteBytes(bytes, text);
}

/**
 * Replaces the outline text inside a document in one transaction, so a
 * live document (synced with the note server) sends it as one update.
 */
export function replaceOutlineInDoc(doc: Y.Doc, text: string): void {
  replaceNoteTextInDoc(doc, text);
}
