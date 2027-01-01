import { beforeEach, describe, expect, it } from "vitest";

import {
  splitPreparedDocument,
  type PreparedDocument,
} from "../../../supabase/functions/shared/preparedDocument.ts";
import { STAGING_REQUEST_CAP_BYTES } from "./stageAdventureDocument";
import {
  saveSourceBook,
  sourceBookKeyFor,
  sourceBookTitleFrom,
  type SourceBookStaging,
} from "./saveSourceBook";

// Seam under test: adding or replacing one source book from a Markdown
// file (#848, spec #708, user story 12). The staging and the apply are
// faked -- the supabase client sits behind them -- so this sees exactly
// what the save hands them: the split book's sections, staged under the
// one request cap as parts holding only that book, applied once; and a
// splitter problem (a repeated explicit key) coming back with its line
// numbers, with nothing staged at all.

const BOOK = `# The Drowned Bell

A short invented adventure. The bell of Saltmere Abbey has rung beneath
the waves for three nights.

## The harbour at dusk

The ferry grinds against a jetty that should be dry.

## The bell tower

Above the harbour, the abbey tower stands empty.
`;

interface Recorded {
  stageCalls: Array<{ playsetId: string; prepared: PreparedDocument }>;
  applyCalls: Array<{ playsetId: string; stagingId: string }>;
  discarded: string[];
}

const state: Recorded = { stageCalls: [], applyCalls: [], discarded: [] };

const STAGING_ID = "22222222-2222-2222-2222-222222222222";

function fakes(overrides: Partial<SourceBookStaging> = {}): SourceBookStaging {
  return {
    stage: (playsetId, prepared) => {
      state.stageCalls.push({ playsetId, prepared });
      return Promise.resolve(STAGING_ID);
    },
    apply: (params) => {
      state.applyCalls.push(params);
      return Promise.resolve({ counts: {}, ids: {} });
    },
    discard: (stagingId) => {
      state.discarded.push(stagingId);
      return Promise.resolve();
    },
    ...overrides,
  };
}

const encoder = new TextEncoder();
const byteLength = (value: unknown) =>
  encoder.encode(JSON.stringify(value)).length;

beforeEach(() => {
  state.stageCalls = [];
  state.applyCalls = [];
  state.discarded = [];
});

describe("saveSourceBook (#848)", () => {
  it("stages the split book under the request cap and applies a document holding only that book", async () => {
    const result = await saveSourceBook(
      {
        playsetId: "playset-1",
        key: "the-drowned-bell",
        title: "The Drowned Bell",
        text: BOOK,
      },
      fakes()
    );

    expect(result).toEqual({
      status: "saved",
      key: "the-drowned-bell",
      title: "The Drowned Bell",
      sectionCount: 3,
    });

    // One staging, one apply, and the apply names that staging.
    expect(state.stageCalls).toHaveLength(1);
    expect(state.stageCalls[0]?.playsetId).toBe("playset-1");
    expect(state.applyCalls).toEqual([
      { playsetId: "playset-1", stagingId: STAGING_ID },
    ]);
    expect(state.discarded).toEqual([]);

    const prepared = state.stageCalls[0]?.prepared;
    expect(prepared).toBeDefined();
    if (!prepared) return;

    // The document holds that one book and nothing else: no header
    // fields (which would overwrite the adventure's own), no other kind.
    expect(prepared.adventure).toEqual({});
    expect(prepared.books).toHaveLength(1);
    expect(prepared.books[0]).toMatchObject({
      key: "the-drowned-bell",
      title: "The Drowned Bell",
    });
    expect(prepared.books[0]?.sections.map((section) => section.key)).toEqual([
      "the-drowned-bell",
      "the-harbour-at-dusk",
      "the-bell-tower",
    ]);
    expect(prepared.pictures).toEqual([]);
    expect(prepared.places).toEqual([]);
    expect(prepared.npcs).toEqual([]);
    expect(prepared.lore).toEqual([]);
    expect(prepared.tables).toEqual([]);
    expect(prepared.handouts).toEqual([]);
    expect(prepared.threats).toEqual([]);
    expect(prepared.chapters).toEqual([]);

    // And the book fits the one request cap: every part under it, the
    // book's sections before the (empty) items.
    const parts = splitPreparedDocument(prepared, STAGING_REQUEST_CAP_BYTES);
    for (const part of parts) {
      expect(byteLength(part)).toBeLessThanOrEqual(STAGING_REQUEST_CAP_BYTES);
    }
    expect(parts[0]?.kind).toBe("header");
    expect(parts.filter((part) => part.kind === "book-section")).toHaveLength(
      3
    );
  });

  it("splits a section bigger than the cap across parts and still applies once", async () => {
    const longChapter = `## A long chapter\n\n${"The tide does not turn. ".repeat(
      50_000
    )}`;
    const result = await saveSourceBook(
      {
        playsetId: "playset-1",
        key: "the-drowned-bell",
        title: "The Drowned Bell",
        text: `${BOOK}\n${longChapter}\n`,
      },
      fakes()
    );

    expect(result).toMatchObject({ status: "saved", key: "the-drowned-bell" });
    const prepared = state.stageCalls[0]?.prepared;
    expect(prepared).toBeDefined();
    if (!prepared) return;
    const parts = splitPreparedDocument(prepared, STAGING_REQUEST_CAP_BYTES);
    for (const part of parts) {
      expect(byteLength(part)).toBeLessThanOrEqual(STAGING_REQUEST_CAP_BYTES);
    }
    // Four sections, one of them too big for a part on its own: more
    // book parts than sections.
    expect(prepared.books[0]?.sections).toHaveLength(4);
    expect(
      parts.filter((part) => part.kind === "book-section").length
    ).toBeGreaterThan(4);
    expect(state.applyCalls).toHaveLength(1);
  });

  it("shows a repeated explicit key's line numbers and stages nothing", async () => {
    const text = [
      "# The Drowned Bell",
      "",
      "## Rumours {#rumours}",
      "",
      "Nobody will say the bell's name after dark.",
      "",
      "## More rumours {#rumours}",
      "",
      "The mayor keeps a ledger of tides.",
      "",
    ].join("\n");

    const result = await saveSourceBook(
      {
        playsetId: "playset-1",
        key: "the-drowned-bell",
        title: "The Drowned Bell",
        text,
      },
      fakes()
    );

    expect(result).toEqual({
      status: "problems",
      problems: [
        {
          line: 7,
          message: 'Duplicate section key "rumours" on lines 3 and 7.',
        },
      ],
    });
    expect(state.stageCalls).toEqual([]);
    expect(state.applyCalls).toEqual([]);
    expect(state.discarded).toEqual([]);
  });

  it("discards the staging and rethrows when the apply refuses", async () => {
    const refusal = new Error("apply refused");
    await expect(
      saveSourceBook(
        {
          playsetId: "playset-1",
          key: "the-drowned-bell",
          title: "The Drowned Bell",
          text: BOOK,
        },
        fakes({ apply: () => Promise.reject(refusal) })
      )
    ).rejects.toBe(refusal);

    expect(state.discarded).toEqual([STAGING_ID]);
  });

  it("rethrows a staging failure with no staging to discard", async () => {
    const refusal = new Error("staging refused");
    await expect(
      saveSourceBook(
        {
          playsetId: "playset-1",
          key: "the-drowned-bell",
          title: "The Drowned Bell",
          text: BOOK,
        },
        fakes({ stage: () => Promise.reject(refusal) })
      )
    ).rejects.toBe(refusal);

    expect(state.applyCalls).toEqual([]);
    expect(state.discarded).toEqual([]);
  });

  it("sends the book's own key when a book is replaced", async () => {
    await saveSourceBook(
      {
        playsetId: "playset-1",
        key: "drowned-bell",
        title: "The Drowned Bell, revised",
        text: BOOK.replace("The bell tower", "The drowned tower"),
      },
      fakes()
    );

    const prepared = state.stageCalls[0]?.prepared;
    expect(prepared?.books[0]?.key).toBe("drowned-bell");
    expect(prepared?.books[0]?.title).toBe("The Drowned Bell, revised");
  });
});

describe("sourceBookTitleFrom (#848)", () => {
  it("takes the file's first heading", () => {
    expect(sourceBookTitleFrom("drowned-bell.md", BOOK)).toBe(
      "The Drowned Bell"
    );
  });

  it("ignores a heading's explicit key and closing hashes", () => {
    expect(
      sourceBookTitleFrom("book.md", "## The Drowned Bell {#bell} ##\n\nText.\n")
    ).toBe("The Drowned Bell");
  });

  it("falls back to the file's name without its extension, with no heading", () => {
    expect(sourceBookTitleFrom("drowned-bell.md", "No heading here.\n")).toBe(
      "drowned-bell"
    );
    expect(sourceBookTitleFrom("The Salt Road.markdown", "")).toBe(
      "The Salt Road"
    );
  });
});

describe("sourceBookKeyFor (#848)", () => {
  it("makes the key from the title by the key rule", () => {
    expect(sourceBookKeyFor("The Drowned Bell", [])).toBe("the-drowned-bell");
    expect(sourceBookKeyFor("Salvage & Salt", [])).toBe("salvage-salt");
  });

  it("numbers a key that is taken", () => {
    expect(sourceBookKeyFor("The Drowned Bell", ["the-drowned-bell"])).toBe(
      "the-drowned-bell-2"
    );
    expect(
      sourceBookKeyFor("The Drowned Bell", [
        "the-drowned-bell",
        "the-drowned-bell-2",
      ])
    ).toBe("the-drowned-bell-3");
  });
});
