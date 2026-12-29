import { markdownToYjsUpdate } from "services/export/markdownToYjs";

/**
 * One note's Markdown converted to its stored base64 content: the
 * converter the builder's apply uses (#379), shared with the
 * hand save (#771) so adventure notes written without a live
 * session store in exactly the same format.
 */
export function encodeMarkdownNoteContent(
  markdown: string | undefined
): string {
  return encodeNoteContent(markdownToYjsUpdate(markdown ?? ""));
}

/**
 * Note contents travel as base64 text in a single row beside each note; the
 * bytes stay opaque to the database. The client encodes and decodes them at
 * its edge, in chunks so large notes never overflow the argument limit.
 */

const CHUNK_SIZE = 0x8000;

export function encodeNoteContent(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK_SIZE));
  }
  return btoa(binary);
}

/**
 * The seed bytes for a world row's saved description: the world row
 * carries the description's saved copy as base64, and this leaf is
 * where that column's bytes are decoded, so the world row mapping can
 * hand its saved description here without importing the Note document
 * module (which imports the world mapping's table name — a cycle,
 * ticket #474). A missing or undecodable saved copy seeds nothing.
 */
export function worldDescriptionSeedBytes(
  savedDescription: string | null
): Uint8Array | undefined {
  if (!savedDescription) {
    return undefined;
  }
  try {
    return decodeNoteContent(savedDescription);
  } catch {
    return undefined;
  }
}

export function decodeNoteContent(content: string): Uint8Array {
  const binary = atob(content);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}
