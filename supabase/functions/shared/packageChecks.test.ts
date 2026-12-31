/**
 * Unit tests for the package checks (#809): the adventure document
 * and the package's files are checked together and every problem is
 * reported at once, in format section 10 style.
 *
 * Seam: `checkPackage` over the invented "The Drowned Bell" fixture
 * package (supabase/tests/fixtures/the-drowned-bell) read through
 * `readPackageManifest`, plus small mutations of the document and
 * the file map — the exact problems and warnings out. What this
 * catches: each check's exact message (including the section 10
 * examples), five problems reported together, content-sniffed
 * picture types, id-form references skipped, passages resolved
 * against stored books, and the three warnings. What it misses:
 * reading a zip or folder, uploads and import screens (later
 * tickets).
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import type { AdventureDocument } from "./adventureDocument.ts";
import { checkPackage, type PackageFileEntry } from "./packageChecks.ts";
import { readPackageManifest } from "./packageReader.ts";

const fixturePath = (relative: string) =>
  new URL(`../../tests/fixtures/the-drowned-bell/${relative}`, import.meta.url);

const fixtureText = () =>
  readFileSync(fixturePath("adventure.json"), "utf8");

const fixtureDocument = (): AdventureDocument => {
  const result = readPackageManifest({
    manifestPath: "adventure.json",
    manifestText: fixtureText(),
    filePaths: [
      "adventure.json",
      "books/main.md",
      "pictures/saltmere-harbour.jpg",
      "pictures/brother-anselm.png",
      "pictures/letter-from-the-abbot.jpg",
    ],
  });
  if (!("document" in result)) throw new Error("fixture should read cleanly");
  // A deep copy the test can mutate without touching the reader's.
  return JSON.parse(JSON.stringify(result.document)) as AdventureDocument;
};

const fixtureFiles = (): Record<string, PackageFileEntry> => ({
  "adventure.json": new TextEncoder().encode(fixtureText()),
  "books/main.md": readFileSync(fixturePath("books/main.md")),
  "pictures/saltmere-harbour.jpg": readFileSync(
    fixturePath("pictures/saltmere-harbour.jpg"),
  ),
  "pictures/brother-anselm.png": readFileSync(
    fixturePath("pictures/brother-anselm.png"),
  ),
  "pictures/letter-from-the-abbot.jpg": readFileSync(
    fixturePath("pictures/letter-from-the-abbot.jpg"),
  ),
});

const SCENE_DEFAULTS = {
  opening: "",
  stakes: "",
  intent: "",
  npcs: [],
  places: [],
  handouts: [],
  threats: [],
  pictures: [],
  notes: "",
};

const PNG_HEAD = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
]);

describe("checkPackage", () => {
  it("passes the fixture package with no problems and no warnings", () => {
    expect(checkPackage(fixtureDocument(), fixtureFiles())).toEqual({
      problems: [],
      warnings: [],
    });
  });

  it("names a missing NPC exactly as section 10 does", () => {
    const document = fixtureDocument();
    const scenes = document.chapters[0]?.scenes;
    if (!scenes) throw new Error("fixture chapter missing");
    const filler = (key: string, title: string) => ({
      ...SCENE_DEFAULTS,
      key,
      title,
    });
    scenes.push(
      filler("low-tide", "Low tide"),
      { ...SCENE_DEFAULTS, key: "the-ferry", title: "The Ferry", npcs: ["otto-b"] },
    );

    expect(checkPackage(document, fixtureFiles()).problems).toEqual([
      'adventure.json: chapters[0].scenes[3] "the-ferry" (The Ferry): npcs names "otto-b", but no NPC has that key.',
    ]);
  });

  it("reports a missing picture file as section 10 does", () => {
    const document = fixtureDocument();
    const filler = (n: number) => ({
      key: `filler-${n}`,
      file: "pictures/saltmere-harbour.jpg",
      caption: "",
      tags: [],
      kind: "other" as const,
      hidden: true,
    });
    document.pictures.push(
      filler(1),
      filler(2),
      filler(3),
      filler(4),
      {
        key: "abbey-map",
        file: "pictures/abbey-map.jpeg",
        caption: "",
        tags: [],
        kind: "map" as const,
        hidden: true,
      },
    );

    expect(checkPackage(document, fixtureFiles()).problems).toEqual([
      'adventure.json: pictures[7] "abbey-map": the file pictures/abbey-map.jpeg is not in the package.',
    ]);
  });

  it("refuses an SVG by name with the format's message", () => {
    const document = fixtureDocument();
    const files = fixtureFiles();
    document.pictures[0] = {
      ...document.pictures[0],
      file: "pictures/abbey-plan.svg",
    } as AdventureDocument["pictures"][number];
    files["pictures/abbey-plan.svg"] = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>',
    );
    delete files["pictures/saltmere-harbour.jpg"];

    expect(checkPackage(document, files).problems).toEqual([
      "pictures/abbey-plan.svg: SVG pictures aren't accepted; use PNG, JPEG, WebP or GIF.",
    ]);
  });

  it("refuses a renamed text file posing as a JPEG, by content", () => {
    const document = fixtureDocument();
    const files = fixtureFiles();
    files["pictures/saltmere-harbour.jpg"] = new TextEncoder().encode(
      "this is plain text, not a picture",
    );

    expect(checkPackage(document, files).problems).toEqual([
      "pictures/saltmere-harbour.jpg: this file is not a PNG, JPEG, WebP or GIF picture.",
    ]);
  });

  it("accepts PNG, JPEG, WebP and GIF by content, including from a first-bytes reader", () => {
    const document = fixtureDocument();
    const files = fixtureFiles();
    // The harbour picture arrives as a reader: JPEG magic bytes plus
    // a total size, without the whole file.
    files["pictures/saltmere-harbour.jpg"] = {
      firstBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]),
      size: 999_999,
    };
    files["pictures/brother-anselm.png"] = {
      firstBytes: new Uint8Array([
        0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50,
      ]),
      size: 999_999,
    };
    files["pictures/letter-from-the-abbot.jpg"] = {
      firstBytes: new TextEncoder().encode("GIF89a"),
      size: 999_999,
    };

    expect(checkPackage(document, files)).toEqual({
      problems: [],
      warnings: [],
    });
  });

  it("suggests the heading one edit away, as section 10 does", () => {
    const document = fixtureDocument();
    const chapter = document.chapters[0];
    const aftermath = document.chapters[1];
    if (!chapter || !aftermath) throw new Error("fixture chapters missing");
    chapter.scenes = chapter.scenes.slice(0, 1);
    aftermath.scenes = [
      {
        ...SCENE_DEFAULTS,
        key: "bell-tower",
        title: "",
        passage: { book: "main", section: "the-belltower" },
      },
    ];

    expect(checkPackage(document, fixtureFiles()).problems).toEqual([
      'adventure.json: chapters[1].scenes[0] "bell-tower": passage section "the-belltower" is not a heading in book "main" (did you mean "the-bell-tower"?).',
    ]);
  });

  it("names the uncovered faces of a table, as section 10 does", () => {
    const document = fixtureDocument();
    const tables = document.tables;
    const first = tables[0];
    const second = tables[1];
    if (!first || !second) throw new Error("fixture tables missing");
    first.key = "weather";
    Object.assign(second, {
      key: "coast-weather",
      name: "Coast weather",
      die: 10,
      rows: [
        { low: 1, high: 6, result: "Fog off the water" },
        { low: 9, high: 10, result: "A squall from the north" },
      ],
    });

    expect(checkPackage(document, fixtureFiles()).problems).toEqual([
      'adventure.json: tables[1] "coast-weather" (Coast weather): rows leave 7 to 8 uncovered on a d10.',
    ]);
  });

  it("names both lines of a repeated explicit section key, as section 10 does", () => {
    const lines = Array.from({ length: 388 }, () => "");
    lines[0] = "# The Drowned Bell";
    lines[119] = "## Rumours at the Inn {#rumours}";
    lines[387] = "## More rumours {#rumours}";
    const files = fixtureFiles();
    files["books/main.md"] = new TextEncoder().encode(lines.join("\n"));

    expect(
      checkPackage(fixtureDocument(), files).problems,
    ).toContain('books/main.md: two headings use the key "rumours" (lines 120 and 388).');
  });

  it("reports five different problems at once", () => {
    const document = fixtureDocument();
    const files = fixtureFiles();
    const mayor = document.npcs[1];
    if (mayor) mayor.key = "anselm";
    const harbour = document.chapters[0]?.scenes[0];
    if (harbour) harbour.npcs = ["otto-b"];
    const map = document.pictures[0];
    if (map) map.file = "pictures/nowhere.jpg";
    const omen = document.tables[1];
    if (omen) {
      omen.die = 10;
      omen.rows = [{ low: 1, high: 6, result: "A sign." }];
    }
    const letter = document.handouts[0];
    if (letter) {
      letter.text = "";
      delete letter.picture;
    }

    expect(checkPackage(document, files).problems).toEqual([
      'adventure.json: npcs[1] "anselm" (Mayor Oka): key "anselm" is used more than once.',
      'adventure.json: chapters[0].scenes[0] "harbour" (The harbour at dusk): npcs names "otto-b", but no NPC has that key.',
      'adventure.json: pictures[0] "harbour-map": the file pictures/nowhere.jpg is not in the package.',
      'adventure.json: tables[1] "omen" (Omen): rows leave 7 to 10 uncovered on a d10.',
      'adventure.json: handouts[0] "letter" (A letter from the abbot): text or picture is required.',
    ]);
  });

  it("checks every kind of reference and names its field", () => {
    const document = fixtureDocument();
    const abbey = document.places[1];
    const saltmere = document.places[0];
    const anselm = document.npcs[0];
    const lore = document.lore[0];
    const letter = document.handouts[0];
    const witch = document.threats[0];
    const harbour = document.chapters[0]?.scenes[0];
    if (!abbey || !saltmere?.hexMap?.cells[0] || !anselm || !lore || !letter || !witch || !harbour) {
      throw new Error("fixture items missing");
    }
    abbey.parent = "nowhere-place";
    abbey.pictures = ["no-such-picture"];
    saltmere.hexMap.cells[0].places = ["ghost-place"];
    if (saltmere.hexMap) saltmere.hexMap.background = "no-map";
    anselm.lastSeenAt = "lost-place";
    lore.pictures = ["no-lore-picture"];
    letter.picture = "no-handout-picture";
    witch.pictures = ["no-threat-picture"];
    harbour.places = ["no-scene-place"];
    harbour.handouts = ["no-scene-handout"];
    harbour.threats = ["no-scene-threat"];
    harbour.pictures = ["no-scene-picture"];
    const bellTower = document.chapters[0]?.scenes[1];
    if (bellTower?.passage) bellTower.passage.book = "no-such-book";

    expect(checkPackage(document, fixtureFiles()).problems).toEqual([
      'adventure.json: places[0] "saltmere" (Saltmere Harbour): hexMap.background names "no-map", but no picture has that key.',
      'adventure.json: places[0] "saltmere" (Saltmere Harbour): hexMap.cells[0].places names "ghost-place", but no place has that key.',
      'adventure.json: places[1] "abbey" (Saltmere Abbey): parent names "nowhere-place", but no place has that key.',
      'adventure.json: places[1] "abbey" (Saltmere Abbey): pictures names "no-such-picture", but no picture has that key.',
      'adventure.json: npcs[0] "anselm" (Brother Anselm): lastSeenAt names "lost-place", but no place has that key.',
      'adventure.json: lore[0] "drowned-bell" (The Drowned Bell): pictures names "no-lore-picture", but no picture has that key.',
      'adventure.json: handouts[0] "letter" (A letter from the abbot): picture names "no-handout-picture", but no picture has that key.',
      'adventure.json: threats[0] "drowned-choir" (The Drowned Choir): pictures names "no-threat-picture", but no picture has that key.',
      'adventure.json: chapters[0].scenes[0] "harbour" (The harbour at dusk): places names "no-scene-place", but no place has that key.',
      'adventure.json: chapters[0].scenes[0] "harbour" (The harbour at dusk): handouts names "no-scene-handout", but no handout has that key.',
      'adventure.json: chapters[0].scenes[0] "harbour" (The harbour at dusk): threats names "no-scene-threat", but no threat has that key.',
      'adventure.json: chapters[0].scenes[0] "harbour" (The harbour at dusk): pictures names "no-scene-picture", but no picture has that key.',
      'adventure.json: chapters[0].scenes[1] "bell-tower" (The bell tower): passage.book names "no-such-book", but no book has that key.',
    ]);
  });

  it("refuses a place inside itself, directly and through its ancestors", () => {
    const document = fixtureDocument();
    const saltmere = document.places[0];
    const abbey = document.places[1];
    if (!saltmere || !abbey) throw new Error("fixture places missing");
    saltmere.parent = "abbey";
    // abbey already has parent "saltmere": a two-place loop.

    expect(checkPackage(document, fixtureFiles()).problems).toEqual([
      'adventure.json: places[0] "saltmere" (Saltmere Harbour): parent makes this place its own ancestor.',
      'adventure.json: places[1] "abbey" (Saltmere Abbey): parent makes this place its own ancestor.',
    ]);

    abbey.parent = "abbey";
    expect(checkPackage(document, fixtureFiles()).problems).toContain(
      'adventure.json: places[1] "abbey" (Saltmere Abbey): parent makes this place its own ancestor.',
    );
  });

  it("refuses unsafe file paths", () => {
    const document = fixtureDocument();
    const files = fixtureFiles();
    const map = document.pictures[0];
    const portrait = document.pictures[1];
    const letter = document.pictures[2];
    if (!map || !portrait || !letter) throw new Error("fixture pictures missing");
    map.file = "../outside.jpg";
    portrait.file = "/absolute.jpg";
    letter.file = "pictures\\back.jpg";

    expect(checkPackage(document, files).problems).toEqual([
      'adventure.json: pictures[0] "harbour-map": the file path "../outside.jpg" is not safe: paths must be relative, use forward slashes, and have no ".." segments.',
      'adventure.json: pictures[1] "anselm": the file path "/absolute.jpg" is not safe: paths must be relative, use forward slashes, and have no ".." segments.',
      'adventure.json: pictures[2] "abbot-letter": the file path "pictures\\back.jpg" is not safe: paths must be relative, use forward slashes, and have no ".." segments.',
    ]);
  });

  it("checks scene keys across all chapters", () => {
    const document = fixtureDocument();
    const aftermath = document.chapters[1];
    if (!aftermath) throw new Error("fixture chapter missing");
    aftermath.scenes = [
      { ...SCENE_DEFAULTS, key: "harbour", title: "Harbour again" },
    ];

    expect(checkPackage(document, fixtureFiles()).problems).toEqual([
      'adventure.json: chapters[1].scenes[0] "harbour" (Harbour again): key "harbour" is used more than once.',
    ]);
  });

  it("refuses a book that is not UTF-8 and one over 5 MB of text", () => {
    const document = fixtureDocument();
    const files = fixtureFiles();
    files["books/main.md"] = new Uint8Array([0x23, 0x20, 0xff, 0xfe]);

    expect(checkPackage(document, files).problems).toEqual([
      "books/main.md: this file is not valid UTF-8 text.",
    ]);

    const bigFiles = fixtureFiles();
    bigFiles["books/main.md"] = {
      firstBytes: new TextEncoder().encode("# Big\n"),
      size: 6 * 1024 * 1024,
    };
    expect(checkPackage(document, bigFiles).problems).toEqual([
      "books/main.md: this book is more than 5 MB of text.",
      "books/main.md: only the first bytes of this book are here, so its text cannot be checked.",
    ]);
  });

  it("reports a book handed over by its first bytes only, within size or not", () => {
    const document = fixtureDocument();
    const files = fixtureFiles();
    files["books/main.md"] = {
      firstBytes: new TextEncoder().encode("# The Drowned Bell\n"),
      size: 100,
    };

    expect(checkPackage(document, files).problems).toEqual([
      "books/main.md: only the first bytes of this book are here, so its text cannot be checked.",
    ]);
  });

  it("refuses SVG found by content in a file named .jpg, and words overlapping and overlong table rows", () => {
    const document = fixtureDocument();
    const files = fixtureFiles();
    files["pictures/saltmere-harbour.jpg"] = new TextEncoder().encode(
      '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>',
    );
    const omen = document.tables[1];
    if (omen) {
      omen.die = 10;
      omen.rows = [
        { low: 1, high: 3, result: "A sign." },
        { low: 3, high: 10, result: "Another sign." },
      ];
    }

    expect(checkPackage(document, files).problems).toEqual([
      "pictures/saltmere-harbour.jpg: SVG pictures aren't accepted; use PNG, JPEG, WebP or GIF.",
      'adventure.json: tables[1] "omen" (Omen): rows overlap: range 3-10 overlaps the ranges before it on a d10.',
    ]);

    const past = fixtureDocument();
    const pastOmen = past.tables[1];
    if (pastOmen) {
      pastOmen.die = 10;
      pastOmen.rows = [{ low: 1, high: 12, result: "Too far." }];
    }
    expect(checkPackage(past, fixtureFiles()).problems).toEqual([
      'adventure.json: tables[1] "omen" (Omen): rows: range 1-12 runs past the die size 10.',
    ]);
  });

  it("checks each book's own file even when two books share a key", () => {
    const document = fixtureDocument();
    const files = fixtureFiles();
    document.books.push({
      key: "main",
      title: "Second main",
      file: "books/second-main.md",
    });
    files["books/second-main.md"] = new Uint8Array([0xff]);

    expect(checkPackage(document, files).problems).toEqual([
      'adventure.json: books[1] "main" (Second main): key "main" is used more than once.',
      "books/second-main.md: this file is not valid UTF-8 text.",
      'adventure.json: chapters[0].scenes[0] "harbour" (The harbour at dusk): passage names no book, but the package has 2 books.',
    ]);
  });

  it("requires a passage to name its book when the package has more than one", () => {
    const document = fixtureDocument();
    const files = fixtureFiles();
    document.books.push({
      key: "second",
      title: "Second book",
      file: "books/second.md",
    });
    files["books/second.md"] = new TextEncoder().encode(
      "# Second\n\n## The harbour at dusk\n",
    );
    const harbour = document.chapters[0]?.scenes[0];
    if (harbour) harbour.passage = { section: "the-harbour-at-dusk" };

    expect(checkPackage(document, files).problems).toEqual([
      'adventure.json: chapters[0].scenes[0] "harbour" (The harbour at dusk): passage names no book, but the package has 2 books.',
    ]);
  });

  it("skips id-form references without a problem", () => {
    const document = fixtureDocument();
    const abbey = document.places[1];
    const anselm = document.npcs[0];
    const letter = document.handouts[0];
    const harbour = document.chapters[0]?.scenes[0];
    if (!abbey || !anselm || !letter || !harbour?.passage) {
      throw new Error("fixture items missing");
    }
    abbey.parent = { id: "stored-place" };
    abbey.pictures = [{ id: "stored-picture" }];
    anselm.lastSeenAt = { id: "stored-place" };
    letter.picture = { id: "stored-picture" };
    harbour.npcs = [{ id: "stored-npc" }];
    harbour.passage.book = { id: "stored-book" };

    expect(checkPackage(document, fixtureFiles()).problems).toEqual([]);
  });

  it("resolves passages against stored books when the document has none", () => {
    const document = fixtureDocument();
    const files = fixtureFiles();
    document.books = [];
    delete files["books/main.md"];
    const storedBooks = [
      {
        key: "main",
        sectionKeys: ["the-drowned-bell", "the-harbour-at-dusk", "rumours", "the-bell-tower"],
      },
    ];

    expect(checkPackage(document, files, { storedBooks })).toEqual({
      problems: [],
      warnings: [],
    });

    const bellTower = document.chapters[0]?.scenes[1];
    if (bellTower?.passage) bellTower.passage.section = "nowhere";
    expect(checkPackage(document, files, { storedBooks }).problems).toEqual([
      'adventure.json: chapters[0].scenes[1] "bell-tower" (The bell tower): passage section "nowhere" is not a heading in book "main".',
    ]);
  });

  it("reports a hex cell outside its sized map, odd rows included", () => {
    const document = fixtureDocument();
    const saltmere = document.places[0];
    if (!saltmere?.hexMap) throw new Error("fixture hex map missing");
    saltmere.hexMap.cells = [
      { row: 8, col: 0, places: [] },
      { row: 1, col: 10, places: [] },
    ];

    expect(checkPackage(document, fixtureFiles()).problems).toEqual([
      'adventure.json: places[0] "saltmere" (Saltmere Harbour): hexMap.cells[0] row 8, col 0 is outside the map (8 rows, 10 cols).',
      'adventure.json: places[0] "saltmere" (Saltmere Harbour): hexMap.cells[1] row 1, col 10 is outside the map (8 rows, 10 cols).',
    ]);
  });

  it("reports a negative hex cell even when the map gives no size", () => {
    const document = fixtureDocument();
    const saltmere = document.places[0];
    if (!saltmere?.hexMap) throw new Error("fixture hex map missing");
    delete saltmere.hexMap.rows;
    delete saltmere.hexMap.cols;
    saltmere.hexMap.cells = [{ row: -1, col: 0, places: [] }];

    expect(checkPackage(document, fixtureFiles()).problems).toEqual([
      'adventure.json: places[0] "saltmere" (Saltmere Harbour): hexMap.cells[0] row -1, col 0 is outside the map.',
    ]);
  });

  it("lists the three warnings and still passes the package", () => {
    const document = fixtureDocument();
    const files = fixtureFiles();
    files["notes/readme.txt"] = new TextEncoder().encode("Nobody names me.");
    document.pictures.push({
      key: "unused-pic",
      file: "pictures/unused.png",
      caption: "",
      tags: [],
      kind: "other",
      hidden: true,
    });
    files["pictures/unused.png"] = PNG_HEAD;
    const book = readFileSync(fixturePath("books/main.md"), "utf8");
    files["books/main.md"] = new TextEncoder().encode(
      `${book}\n![Nowhere](pictures/nowhere.jpg)\n`,
    );

    expect(checkPackage(document, files)).toEqual({
      problems: [],
      warnings: [
        "notes/readme.txt: nothing in the package names this file.",
        'adventure.json: pictures[3] "unused-pic": this picture is not used anywhere.',
        "books/main.md: the image pictures/nowhere.jpg matches no picture in the package.",
      ],
    });
  });
});
