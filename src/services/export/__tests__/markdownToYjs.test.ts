// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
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

  it("round-trips empty Markdown to an empty string", () => {
    expect(yjsUpdateToMarkdown(markdownToYjsUpdate(""))).toBe("");
  });
});
