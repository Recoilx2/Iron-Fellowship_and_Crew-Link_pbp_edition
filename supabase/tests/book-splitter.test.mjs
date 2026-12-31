import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = dirname(fileURLToPath(import.meta.url));
const MODULE = join(dir, "..", "functions", "shared", "bookSplitter.ts");

describe("book splitter node import (#797)", () => {
  it("imports with plain node and splits a short book", async () => {
    const { splitBook, joinSections, cleanBookText } = await import(
      pathToFileURL(MODULE).href
    );

    const book =
      "\uFEFFPreface.\r\n## The Ferry Crossing\r\n```\r\n# code\r\n```\r\n## Next\r\nText.\r\n";
    const { sections, problems } = splitBook(book, { title: "Saltmere" });

    assert.deepEqual(problems, []);
    assert.deepEqual(
      sections.map((section) => section.key),
      ["start", "the-ferry-crossing", "next"]
    );
    assert.equal(sections[0].heading, "Saltmere");
    assert.equal(sections[0].level, 0);
    assert.equal(joinSections(sections), cleanBookText(book));
  });
});
