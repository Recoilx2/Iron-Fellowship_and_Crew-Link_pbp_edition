// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import * as Y from "yjs";
import { yDocToProsemirrorJSON } from "y-prosemirror";
import { markdownToYjsUpdate } from "../markdownToYjs";
import { yjsUpdateToMarkdown } from "../yjsToMarkdown";

describe("markdownToYjsUpdate", () => {
  it("round-trips headings, paragraphs, bold, italic, a list and a link through yjsUpdateToMarkdown", () => {
    const markdown = [
      "# Title",
      "",
      "Opening paragraph with **bold**, *italic* and a [link](https://example.com).",
      "",
      "- one",
      "- two",
    ].join("\n");

    const update = markdownToYjsUpdate(markdown);

    expect(yjsUpdateToMarkdown(update)).toBe(markdown);
  });

  it("gives empty Markdown a document holding one empty paragraph, which reads back as an empty string", () => {
    const update = markdownToYjsUpdate("");

    // yjsUpdateToMarkdown also returns "" for a missing or unreadable
    // update, so decode the update itself: it must be a real document
    // with nothing in it.
    expect(update.length).toBeGreaterThan(0);
    const yDoc = new Y.Doc();
    Y.applyUpdate(yDoc, update);
    expect(yDocToProsemirrorJSON(yDoc, "default")).toEqual({
      type: "doc",
      content: [{ type: "paragraph" }],
    });
    yDoc.destroy();
    expect(yjsUpdateToMarkdown(update)).toBe("");
  });
});
