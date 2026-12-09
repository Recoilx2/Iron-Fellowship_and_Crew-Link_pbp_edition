import * as Y from "yjs";
import { TiptapTransformer } from "@hocuspocus/transformer";

import { decodeNoteContent, encodeNoteContent } from "./noteContent";

/**
 * The plain-text edge of every note document (generalised from the campaign
 * outline's conversion, ticket #425): a note lives as Yjs bytes on the note
 * server (base64 beside the note row), while readers, previews, Apply and
 * Undo all work in plain text.
 *
 * The shared note editor binds its content to the TipTap `default`
 * fragment (the collaboration extension's default field), so that is
 * where real note text lives; the plain `body` text only carries text in
 * fixtures that seed bytes by hand. Reads prefer the `default` fragment
 * and fall back to `body`; writes replace the `default` fragment with the
 * same delete-plus-insert surgery a collaborating client performs, so
 * open editors converge on the new text through the usual sync instead of
 * showing old and new text side by side. Writes run on the live document
 * held by the note server (see noteDocument.ts); recomputing bytes from
 * anything but that document would merge as duplicated text.
 */

function tipTapDocument(text: string): Record<string, unknown> {
  return {
    type: "doc",
    content: text.split("\n").map((line) => ({
      type: "paragraph",
      content: line ? [{ type: "text", text: line }] : [],
    })),
  };
}

function inlineText(node: unknown): string {
  if (Array.isArray(node)) {
    return node.map(inlineText).join("");
  }
  if (node && typeof node === "object") {
    const record = node as { text?: unknown; content?: unknown };
    if (typeof record.text === "string") {
      return record.text;
    }
    if (Array.isArray(record.content)) {
      return inlineText(record.content);
    }
  }
  return "";
}

function tipTapText(json: unknown): string {
  const content = (json as { content?: unknown } | null)?.content;
  if (!Array.isArray(content)) {
    return inlineText(json);
  }
  return content.map(inlineText).join("\n");
}

/**
 * Encodes plain text as hand-seeded note bytes (the `body` text root), for
 * fixtures. Live notes are written through a document instead.
 */
export function encodeNoteText(text: string): string {
  if (!text || text.trim().length === 0) {
    throw new Error("Note text to encode must be non-blank.");
  }
  const doc = new Y.Doc();
  doc.getText("body").insert(0, text);
  return encodeNoteContent(Y.encodeStateAsUpdate(doc));
}

/** The note text held by a (possibly live) document. */
export function readNoteTextFromDoc(doc: Y.Doc): string {
  const tipTap = tipTapText(TiptapTransformer.fromYdoc(doc, "default"));
  if (tipTap.trim().length > 0) {
    return tipTap;
  }
  return doc.getText("body").toString();
}

export function decodeNoteBytes(bytes: Uint8Array): string {
  if (!bytes || bytes.length === 0) {
    return "";
  }
  try {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, bytes);
    return readNoteTextFromDoc(doc);
  } catch {
    return "";
  }
}

/** Decodes a saved copy's base64 content to plain text; never throws. */
export function decodeNoteText(
  content: string | null | undefined
): string {
  if (!content) {
    return "";
  }
  try {
    return decodeNoteBytes(decodeNoteContent(content));
  } catch {
    return "";
  }
}

/**
 * Returns fresh note-server bytes with the note text replaced, leaving
 * every other document root untouched. A pure byte-level variant of
 * replaceNoteTextInDoc, kept for tests and for building fixtures; live
 * writes use the document path.
 */
export function replaceNoteBytes(
  bytes: Uint8Array | null | undefined,
  text: string
): Uint8Array {
  const doc = new Y.Doc();
  if (bytes && bytes.length > 0) {
    try {
      Y.applyUpdate(doc, bytes);
    } catch {
      // Undecodable bytes read as empty; the replacement still lands.
    }
  }
  replaceNoteTextInDoc(doc, text);
  return Y.encodeStateAsUpdate(doc);
}

/**
 * Replaces the note text inside a document in one transaction, so a live
 * document (synced with the note server) sends it as one update.
 */
export function replaceNoteTextInDoc(doc: Y.Doc, text: string): void {
  const built = TiptapTransformer.toYdoc(tipTapDocument(text), "default");
  const fresh = built.getXmlFragment("default").toArray();
  doc.transact(() => {
    const body = doc.getText("body");
    body.delete(0, body.length);
    const fragment = doc.getXmlFragment("default");
    fragment.delete(0, fragment.length);
    for (const child of fresh) {
      fragment.push([
        (child as unknown as { clone: () => Y.XmlElement | Y.XmlText }).clone(),
      ]);
    }
  });
}

/**
 * Appends text as a new paragraph after the document's current text,
 * keeping the existing text. Adding to an empty document just sets it.
 */
export function appendNoteTextInDoc(doc: Y.Doc, text: string): void {
  const current = readNoteTextFromDoc(doc);
  replaceNoteTextInDoc(doc, current ? `${current}\n${text}` : text);
}
