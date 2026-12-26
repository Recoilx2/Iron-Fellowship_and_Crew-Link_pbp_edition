import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import { Markdown } from "tiptap-markdown";
import { prosemirrorJSONToYDoc } from "y-prosemirror";
import * as Y from "yjs";

const FRAGMENT_FIELD = "default";

/**
 * Convert Markdown to a Yjs update payload in the same shape note contents
 * store (the `default` fragment, the app editors' nodes and marks). This is
 * the reverse of `yjsUpdateToMarkdown`: with that function's reader,
 * Markdown with headings, paragraphs, bold, italic, lists and links comes
 * back unchanged, and empty Markdown reads back as an empty string.
 *
 * Runs the conversion through a detached tiptap Editor configured exactly
 * as `yjsUpdateToMarkdown`'s, so the round trip is exact. Each call
 * constructs and destroys its own Editor and Y.Doc, so callers don't share
 * state.
 */
export function markdownToYjsUpdate(markdown: string): Uint8Array {
  const editor = new Editor({
    extensions: [
      StarterKit.configure({ history: false }),
      Link,
      Markdown.configure({ html: false, tightLists: true }),
    ],
    content: markdown,
  });

  let yDoc: Y.Doc;
  try {
    yDoc = prosemirrorJSONToYDoc(editor.schema, editor.getJSON(), FRAGMENT_FIELD);
  } finally {
    editor.destroy();
  }

  try {
    return Y.encodeStateAsUpdate(yDoc);
  } finally {
    yDoc.destroy();
  }
}
