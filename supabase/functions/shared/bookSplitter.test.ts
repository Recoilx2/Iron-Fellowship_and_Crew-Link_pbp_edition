/**
 * Unit tests for the book splitter (#797, spec section 6 of
 * docs/adventure-package.md).
 *
 * Seam: `splitBook` / `joinSections` / `cleanBookText` / `slugKey` over
 * invented Markdown books — the sections and problems out. What this
 * catches: every example heading from the package format with its exact
 * key, explicit keys reserved before derived ones, a repeated explicit
 * key naming both line numbers, headings inside fences not splitting,
 * the `start` section for a preface, and a byte-for-byte join of a book
 * with a byte-order mark, CRLF endings and a fenced block. What it
 * misses: storing books, searching them and reading them (later tickets).
 */
import { describe, expect, it } from "vitest";

import {
  cleanBookText,
  joinSections,
  numberedKey,
  slugKey,
  splitBook,
} from "./bookSplitter";

describe("splitBook section keys", () => {
  it("gives every example heading from the format its exact key", () => {
    const book = [
      "## The Ferry Crossing",
      "Across the water.",
      "#### SHADOWS OVER SALTMÈRE",
      "Certain people.",
      "### 3. The Courtyard",
      "A walled yard.",
      "#### RESOLUTION",
      "First ending.",
      "#### RESOLUTION",
      "Second ending.",
      "## Rumours at the Inn {#rumours}",
      "Whispers.",
      "## **Handout 1:** _Wanted!_",
      "A poster.",
      "## 第一章",
      "Opening.",
    ].join("\n");

    const { sections, problems } = splitBook(book, { title: "Saltmere" });

    expect(problems).toEqual([]);
    expect(sections.map((section) => section.key)).toEqual([
      "the-ferry-crossing",
      "shadows-over-saltmere",
      "3-the-courtyard",
      "resolution",
      "resolution-2",
      "rumours",
      "handout-1-wanted",
      "section",
    ]);
    expect(sections.map((section) => section.level)).toEqual([
      2, 4, 3, 4, 4, 2, 2, 2,
    ]);
    expect(sections.map((section) => section.position)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7,
    ]);
    expect(sections[5]?.heading).toBe("Rumours at the Inn");
    expect(sections[0]?.markdown).toBe(
      "## The Ferry Crossing\nAcross the water.\n"
    );
  });

  it("reserves explicit keys first, so an earlier derived key is numbered", () => {
    const { sections } = splitBook(
      "## Rumours\nFirst.\n## Inn Gossip {#rumours}\nSecond.\n",
      { title: "Saltmere" }
    );

    expect(sections.map((section) => section.key)).toEqual([
      "rumours-2",
      "rumours",
    ]);
  });

  it("names both line numbers when an explicit key repeats", () => {
    const book = [
      "## Rumours at the Inn {#rumours}",
      "Whispers.",
      "## More Rumours {#rumours}",
      "Again.",
    ].join("\n");

    const { problems } = splitBook(book, { title: "Saltmere" });

    expect(problems).toHaveLength(1);
    expect(problems[0]?.line).toBe(3);
    expect(problems[0]?.message).toContain("1");
    expect(problems[0]?.message).toContain("3");
    expect(problems[0]?.message).toContain("rumours");
  });

  it("drops a closing run of hashes from the heading text", () => {
    const { sections } = splitBook("## The Ferry Crossing ##\nText.\n", {
      title: "Saltmere",
    });

    expect(sections[0]?.heading).toBe("The Ferry Crossing");
    expect(sections[0]?.key).toBe("the-ferry-crossing");
  });

  it("splits at a heading indented by up to three spaces, but not four", () => {
    const { sections } = splitBook(
      "   ## Indented\nText.\n    ## Code, not a heading\nMore.\n",
      { title: "Saltmere" }
    );

    expect(sections.map((section) => section.key)).toEqual(["indented"]);
  });
});

describe("splitBook fences and preface", () => {
  it("does not split at headings inside backtick or tilde fences", () => {
    const book = [
      "## Real Heading",
      "",
      "```",
      "# Not a heading",
      "```",
      "",
      "~~~",
      "# Also not a heading",
      "~~~",
      "",
      "## After",
      "Text.",
    ].join("\n");

    const { sections } = splitBook(book, { title: "Saltmere" });

    expect(sections.map((section) => section.key)).toEqual([
      "real-heading",
      "after",
    ]);
    expect(sections[0]?.markdown).toContain("# Not a heading");
    expect(sections[0]?.markdown).toContain("# Also not a heading");
  });

  it("makes text before the first heading the start section", () => {
    const book = "Preface text.\nMore preface.\n\n## The Ferry Crossing\nText.\n";

    const { sections } = splitBook(book, { title: "Saltmere" });

    expect(sections.map((section) => section.key)).toEqual([
      "start",
      "the-ferry-crossing",
    ]);
    expect(sections[0]).toMatchObject({
      heading: "Saltmere",
      level: 0,
      position: 0,
      markdown: "Preface text.\nMore preface.\n\n",
    });
    expect(joinSections(sections)).toBe(book);
  });

  it("does not split at underlined (Setext) headings", () => {
    const book = "A Title\n=======\nText.\n## Real\nMore.\n";

    const { sections } = splitBook(book, { title: "Saltmere" });

    expect(sections.map((section) => section.key)).toEqual(["start", "real"]);
    expect(sections[0]?.markdown).toBe("A Title\n=======\nText.\n");
  });

  it("makes a headingless book a single start section", () => {
    const { sections } = splitBook("Just text.\n", { title: "Saltmere" });

    expect(sections).toEqual([
      {
        key: "start",
        heading: "Saltmere",
        level: 0,
        position: 0,
        markdown: "Just text.\n",
      },
    ]);
  });

  it("keeps blank lines before the first heading so the join is exact", () => {
    const book = "\n\n## Heading\nText.\n";

    const { sections } = splitBook(book, { title: "Saltmere" });

    expect(sections.map((section) => section.key)).toEqual(["heading"]);
    expect(sections[0]?.markdown).toBe(book);
    expect(joinSections(sections)).toBe(book);
  });

  it("keeps a blank-only book whole as the start section", () => {
    const { sections } = splitBook("\n\n", { title: "Saltmere" });

    expect(sections).toEqual([
      {
        key: "start",
        heading: "Saltmere",
        level: 0,
        position: 0,
        markdown: "\n\n",
      },
    ]);
    expect(joinSections(sections)).toBe("\n\n");
  });

  it("names the collision when an explicit key is start and a preface uses it", () => {
    const { problems } = splitBook("Preface.\n## Foo {#start}\nText.\n", {
      title: "Saltmere",
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]?.line).toBe(2);
    expect(problems[0]?.message).toContain("start");
    expect(problems[0]?.message).toContain("1");
    expect(problems[0]?.message).toContain("2");
  });

  it("returns a problem for an invalid explicit key instead of slugging it in", () => {
    const { sections, problems } = splitBook(
      "## Rumours {#RUMOURS}\nText.\n",
      { title: "Saltmere" }
    );

    expect(problems).toHaveLength(1);
    expect(problems[0]?.line).toBe(1);
    expect(problems[0]?.message).toContain("RUMOURS");
    expect(sections[0]?.heading).toBe("Rumours");
    expect(sections[0]?.key).toBe("rumours");
  });

  it("returns a problem for an explicit key over 64 characters", () => {
    const longKey = "a".repeat(65);
    const { problems } = splitBook(`## Rumours {#${longKey}}\nText.\n`, {
      title: "Saltmere",
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]?.line).toBe(1);
  });

  it("returns no sections for an empty book", () => {
    expect(splitBook("", { title: "Saltmere" }).sections).toEqual([]);
    expect(joinSections([])).toBe("");
  });
});

describe("cleanBookText and joinSections", () => {
  it("joins back to the cleaned book byte for byte", () => {
    const book =
      "\uFEFF## The Ferry Crossing\r\n\r\n```\r\n# code\r\n```\r\n## Next\r\nText.\r\n";
    const cleaned =
      "## The Ferry Crossing\n\n```\n# code\n```\n## Next\nText.\n";

    expect(cleanBookText(book)).toBe(cleaned);

    const { sections, problems } = splitBook(book, { title: "Saltmere" });

    expect(problems).toEqual([]);
    expect(joinSections(sections)).toBe(cleaned);
  });

  it("turns old Mac line endings into line feeds", () => {
    expect(cleanBookText("One\rTwo\r\nThree\n")).toBe("One\nTwo\nThree\n");
  });
});

describe("slugKey", () => {
  it("keeps link text and image alt text, and drops formatting marks", () => {
    expect(slugKey("[Saltmere](https://example.com) ![Harbour](h.jpg)")).toBe(
      "saltmere-harbour"
    );
    expect(slugKey("**Bold** _and_ `code`")).toBe("bold-and-code");
  });

  it("cuts to 64 characters and drops a trailing hyphen again", () => {
    expect(slugKey("a".repeat(70))).toBe("a".repeat(64));
    expect(slugKey(`${"a".repeat(63)} b`)).toBe("a".repeat(63));
  });

  it("becomes section when nothing usable remains", () => {
    expect(slugKey("!!!")).toBe("section");
    expect(slugKey("")).toBe("section");
  });
});

describe("numberedKey", () => {
  it("returns the key when free and the first free numbered form otherwise", () => {
    const taken = new Set(["rumours", "rumours-2"]);

    expect(numberedKey("rumours", taken)).toBe("rumours-3");
    expect(numberedKey("inn", taken)).toBe("inn");
  });

  it("keeps a numbered key within 64 characters", () => {
    const taken = new Set(["a".repeat(64)]);

    const numbered = numberedKey("a".repeat(64), taken);

    expect(numbered).toBe(`${"a".repeat(62)}-2`);
    expect(numbered).toHaveLength(64);
  });
});
