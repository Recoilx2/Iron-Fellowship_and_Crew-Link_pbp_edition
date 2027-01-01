import { afterEach, describe, expect, it } from "vitest";

import { searchAdventureBooks } from "api-calls/playsets/searchAdventureBooks";
import {
  adminClient,
  createPerson,
  deletePerson,
  liveStackConfig,
  type LivePerson,
  type LiveStackConfig,
} from "api-calls/testing/liveHarness";
import {
  insertPlaysetAs,
  readAsAdmin,
  signSingletonInAs,
  signSingletonOut,
} from "api-calls/testing/playsetLiveHarness";
import { splitBook } from "../../../supabase/functions/shared/bookSplitter.ts";
import type { PreparedDocument } from "../../../supabase/functions/shared/preparedDocument.ts";
import { applyStagedDocument } from "./applyAdventureDocument";
import { stageDocument } from "./stageAdventureDocument";

const config = liveStackConfig();

// Seam under test: the apply's step for source books (#837, spec
// #708) through the real client — a staged book lands as sections
// in order (a section split across staged parts stored whole) and
// is searchable straight away, and applying the same book key again
// replaces its sections while a scene's passage link to a surviving
// heading still resolves by section key. They skip without a stack,
// like every other live test.
describe.skipIf(!config)("applying a staged document's books", () => {
  const cfg = config as LiveStackConfig;
  let people: LivePerson[] = [];
  let playsetIds: string[] = [];

  afterEach(async () => {
    await signSingletonOut().catch(() => {});
    if (playsetIds.length > 0) {
      await adminClient(cfg).from("playsets").delete().in("id", playsetIds);
      playsetIds = [];
    }
    await Promise.all(
      people.map((person) => deletePerson(cfg, person.userId).catch(() => {}))
    );
    people = [];
  });

  async function setUpCreator(label: string) {
    const creator = await createPerson(cfg, "creator");
    people.push(creator);
    const playsetId = await insertPlaysetAs(creator, label, playsetIds);
    return { creator, playsetId };
  }

  /** A small prepared document holding only the book a test varies. */
  function preparedWithBook(
    book: PreparedDocument["books"][number]
  ): PreparedDocument {
    return {
      formatVersion: 1,
      adventure: {
        name: "Applied Adventure",
        description: "A description.",
        introduction: "An introduction.",
        useSettingTruths: false,
      },
      books: [book],
      pictures: [],
      places: [],
      npcs: [],
      lore: [],
      tables: [],
      handouts: [],
      threats: [],
      chapters: [],
    };
  }

  const byteLength = (text: string) => Buffer.byteLength(text, "utf8");

  it("adds the staged book's sections in order, a split section whole, searchable straight away", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpCreator("Apply Books Adventure");
    const harbourBody =
      "The ferry grinds against a jetty that should be dry. ".repeat(90) +
      "A bellwether café flag snaps above the harbour steps.\n";
    const { sections, problems } = splitBook(
      "# The Drowned Bell\n\n" +
        "Saltmere keeps its accounts in a ledger of tides.\n\n" +
        "## The harbour at dusk\n\n" +
        harbourBody +
        "\n## Rumours\n\n" +
        "Nobody in Saltmere will say the bell's name after dark.\n",
      { title: "The Drowned Bell" }
    );
    expect(problems).toEqual([]);
    const prepared = preparedWithBook({
      key: "main",
      title: "The Drowned Bell",
      sections,
    });
    await signSingletonInAs(creator);
    const stagingId = await stageDocument(playsetId, prepared, {
      cap: 2048,
    });

    // The harbour section really was split across staged parts, so
    // storing it whole below proves the assembler joined it.
    const parts = await readAsAdmin(cfg, "playset_stagings", "staging_id", stagingId);
    const harbourParts = parts.filter(
      (part: { kind: string; content: { section?: { key?: string } } }) =>
        part.kind === "book-section" &&
        part.content?.section?.key === "the-harbour-at-dusk"
    );
    expect(harbourParts.length).toBeGreaterThan(1);

    const result = await applyStagedDocument({ playsetId, stagingId });
    expect(result.counts.books).toBe(1);
    const bookId = result.ids.books?.["main"];
    expect(typeof bookId).toBe("string");

    const books = await readAsAdmin(cfg, "playset_books", "playset_id", playsetId);
    expect(books).toHaveLength(1);
    expect(books[0]).toMatchObject({
      id: bookId,
      key: "main",
      title: "The Drowned Bell",
      sort_order: 0,
      size_bytes: sections.reduce(
        (total, section) => total + byteLength(section.markdown),
        0
      ),
    });

    const sectionRows = (
      await readAsAdmin(cfg, "playset_book_sections", "book_id", bookId ?? "")
    ).sort(
      (a: { position: number }, b: { position: number }) =>
        a.position - b.position
    );
    expect(
      sectionRows.map((row: { key: string }) => row.key)
    ).toEqual(sections.map((section) => section.key));
    for (const [index, section] of sections.entries()) {
      expect(sectionRows[index]).toMatchObject({
        key: section.key,
        heading: section.heading,
        level: section.level,
        position: section.position,
        markdown: section.markdown,
      });
    }

    const hits = await searchAdventureBooks({
      playsetId,
      query: "bellwether",
    });
    expect(hits.map((hit) => hit.sectionKey)).toEqual(["the-harbour-at-dusk"]);
    expect(hits[0]).toMatchObject({ bookKey: "main" });
  });

  it("applying a book with an existing key replaces its sections and keeps its key, so a scene's passage still resolves", { timeout: 120000 }, async () => {
    const { creator, playsetId } = await setUpCreator("Replace Books Adventure");
    const firstSections = splitBook(
      "# The Drowned Bell\n\nA first telling.\n\n" +
        "## The harbour at dusk\n\nThe first harbour.\n\n" +
        "## The bell tower\n\nThe tower passage.\n",
      { title: "The Drowned Bell" }
    ).sections;
    await signSingletonInAs(creator);
    const firstStaging = await stageDocument(
      playsetId,
      preparedWithBook({
        key: "main",
        title: "The Drowned Bell",
        sections: firstSections,
      })
    );
    const first = await applyStagedDocument({
      playsetId,
      stagingId: firstStaging,
    });
    const firstBookId = first.ids.books?.["main"] ?? "";

    // A scene written from the harbour passage, by book and section key.
    const { data: chapter, error: chapterError } = await creator.client
      .from("playset_chapters")
      .insert({ playset_id: playsetId, title: "Chapter One" })
      .select("id")
      .single();
    expect(chapterError).toBeNull();
    const { error: sceneError } = await creator.client
      .from("playset_scenes")
      .insert({
        playset_id: playsetId,
        chapter_id: (chapter as { id: string }).id,
        title: "The Harbour at Dusk",
        passage_book: "main",
        passage_section: "the-harbour-at-dusk",
      });
    expect(sceneError).toBeNull();

    // The same book key again: the harbour heading survives with new
    // text, the bell tower section goes, a quay section arrives.
    const secondSections = splitBook(
      "# The Drowned Bell\n\nA second telling.\n\n" +
        "## The harbour at dusk\n\nThe harbour again, with a new lamp.\n\n" +
        "## The quay\n\nBoats at the quay.\n",
      { title: "The Drowned Bell" }
    ).sections;
    const secondStaging = await stageDocument(
      playsetId,
      preparedWithBook({
        key: "main",
        title: "The Drowned Bell, Revised",
        sections: secondSections,
      })
    );
    const second = await applyStagedDocument({
      playsetId,
      stagingId: secondStaging,
    });
    expect(second.counts.books).toBe(1);

    const books = await readAsAdmin(cfg, "playset_books", "playset_id", playsetId);
    expect(books).toHaveLength(1);
    expect(books[0]).toMatchObject({
      id: firstBookId,
      key: "main",
      title: "The Drowned Bell, Revised",
      size_bytes: secondSections.reduce(
        (total, section) => total + byteLength(section.markdown),
        0
      ),
    });

    const sectionRows = (
      await readAsAdmin(cfg, "playset_book_sections", "book_id", firstBookId)
    ).sort(
      (a: { position: number }, b: { position: number }) =>
        a.position - b.position
    );
    expect(sectionRows.map((row: { key: string }) => row.key)).toEqual([
      "the-drowned-bell",
      "the-harbour-at-dusk",
      "the-quay",
    ]);
    const harbour = sectionRows.find(
      (row: { key: string }) => row.key === "the-harbour-at-dusk"
    );
    expect(harbour?.markdown).toBe(
      secondSections.find((section) => section.key === "the-harbour-at-dusk")
        ?.markdown
    );

    // The scene's passage (book "main", section "the-harbour-at-dusk")
    // resolves again against the replaced book's sections.
    const [scene] = await readAsAdmin(
      cfg,
      "playset_scenes",
      "playset_id",
      playsetId
    );
    expect(scene).toMatchObject({
      passage_book: "main",
      passage_section: "the-harbour-at-dusk",
    });
    expect(
      sectionRows.some(
        (row: { key: string }) => row.key === scene.passage_section
      )
    ).toBe(true);

    const hits = await searchAdventureBooks({
      playsetId,
      query: "new lamp",
    });
    expect(hits.map((hit) => hit.sectionKey)).toContain("the-harbour-at-dusk");
  });
});
