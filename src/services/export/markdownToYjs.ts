import { prosemirrorJSONToYDoc } from "y-prosemirror";
import * as Y from "yjs";
import { NOTE_FRAGMENT_FIELD, createNoteEditor } from "./noteEditor";

/**
 * Convert Markdown to a Yjs update payload in the same shape note contents
 * store (the `default` fragment, the app editors' nodes and marks). This is
 * the reverse of `yjsUpdateToMarkdown`: with that function's reader,
 * Markdown with headings, paragraphs, bold, italic, lists and links comes
 * back unchanged. Empty Markdown gives a real, non-empty update: a
 * document holding one empty paragraph, which reads back as an empty
 * string.
 *
 * Runs the conversion through the same detached tiptap Editor setup as
 * `yjsUpdateToMarkdown` (`createNoteEditor`), so the round trip is exact. Each call
 * constructs and destroys its own Editor and Y.Doc, so callers don't share
 * state.
 */
export function markdownToYjsUpdate(markdown: string): Uint8Array {
  const editor = createNoteEditor(markdown);

  let yDoc: Y.Doc;
  try {
    yDoc = prosemirrorJSONToYDoc(editor.schema, editor.getJSON(), NOTE_FRAGMENT_FIELD);
  } finally {
    editor.destroy();
  }

  try {
    return Y.encodeStateAsUpdate(yDoc);
  } finally {
    yDoc.destroy();
  }
}
