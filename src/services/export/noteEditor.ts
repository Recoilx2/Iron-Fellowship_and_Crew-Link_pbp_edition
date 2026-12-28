import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import { Markdown } from "tiptap-markdown";

/** The Yjs fragment the app's note editors store their content in. */
export const NOTE_FRAGMENT_FIELD = "default";

/**
 * A detached tiptap Editor with the nodes and marks the app's editors
 * use, for converting note content to and from Markdown. Both
 * directions build it here so a round trip is exact. The caller owns
 * the Editor and must destroy it.
 */
export function createNoteEditor(
  content: string | Record<string, unknown>
): Editor {
  return new Editor({
    extensions: [
      StarterKit.configure({ history: false }),
      Link,
      Markdown.configure({ html: false, tightLists: true }),
    ],
    content,
  });
}
