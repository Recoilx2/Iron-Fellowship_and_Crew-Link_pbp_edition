import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { getSupabaseClient } from "config/supabase.config";
import { splitBook } from "../../../supabase/functions/shared/bookSplitter.ts";
import {
  assembleStagedParts,
  splitPreparedDocument,
  type PreparedDocument,
  type StagedPartRow,
} from "../../../supabase/functions/shared/preparedDocument.ts";
import { readPackageManifest } from "../../../supabase/functions/shared/packageReader.ts";

vi.mock("config/supabase.config");

// Seam under test: the staging writer's public behaviour (#823) —
// stageDocument splits a prepared document into parts each under the
// request cap (book sections first, an oversize section chunked) and
// inserts them one request per part, and the parts reassemble to the
// original prepared document. The supabase client is the boundary:
// the fake records the begin call and every inserted row.

const FIXTURE = new URL(
  "../../../supabase/tests/fixtures/the-drowned-bell/",
  import.meta.url
);
const FILE_PATHS = [
  "adventure.json",
  "books/main.md",
  "pictures/saltmere-harbour.jpg",
  "pictures/brother-anselm.png",
  "pictures/letter-from-the-abbot.jpg",
];

function noteContent(markdown: string): string {
  return Buffer.from(markdown, "utf8").toString("base64");
}

/** The #807 fixture as a prepared document, plus one 200 KB section. */
function fixturePrepared(): PreparedDocument {
  const manifestText = readFileSync(
    new URL("adventure.json", FIXTURE),
    "utf8"
  );
  const result = readPackageManifest({
    manifestPath: "adventure.json",
    manifestText,
    filePaths: FILE_PATHS,
  });
  if ("problems" in result) throw new Error(result.problems.join("; "));
  const document = result.document;
  const bookText = readFileSync(new URL("books/main.md", FIXTURE), "utf8");
  const { sections } = splitBook(bookText, {
    title: document.books[0]?.title ?? "The Drowned Bell",
  });
  const oversizeSections = sections.map((section, index) =>
    index === 1
      ? { ...section, markdown: section.markdown + "x".repeat(200_000) }
      : section
  );
  return {
    formatVersion: 1,
    generator: document.generator,
    adventure: document.adventure,
    books: [
      {
        key: document.books[0]?.key ?? "main",
        title: document.books[0]?.title ?? "The Drowned Bell",
        sections: oversizeSections,
      },
    ],
    pictures: document.pictures.map((picture) => ({
      key: picture.key,
      caption: picture.caption,
      tags: picture.tags,
      kind: picture.kind,
      hidden: picture.hidden,
      storageName: `playsets/playset-1/${"a".repeat(64)}.jpg`,
      previewName: null,
      digest: "a".repeat(64),
      originalFileName: picture.file,
      packagePath: picture.file,
      mimeType: "image/jpeg",
      sizeBytes: 1234,
      width: null,
      height: null,
    })),
    places: document.places.map((place) => {
      const { description, gmNotes, ...rest } = place;
      return {
        ...rest,
        publicNoteContent: noteContent(description),
        gmNoteContent: noteContent(gmNotes),
      };
    }),
    npcs: document.npcs.map((npc) => {
      const { description, gmNotes, ...rest } = npc;
      return {
        ...rest,
        publicNoteContent: noteContent(description),
        gmNoteContent: noteContent(gmNotes),
      };
    }),
    lore: document.lore.map((entry) => {
      const { text, gmNotes, ...rest } = entry;
      return {
        ...rest,
        publicNoteContent: noteContent(text),
        gmNoteContent: noteContent(gmNotes),
      };
    }),
    tables: document.tables,
    handouts: document.handouts,
    threats: document.threats,
    chapters: document.chapters,
  };
}

const encoder = new TextEncoder();
const byteLength = (value: unknown) =>
  encoder.encode(JSON.stringify(value)).length;

interface InsertedRow {
  staging_id: string;
  playset_id: string;
  part_number: number;
  kind: string;
  content: unknown;
}

const state = {
  rows: [] as InsertedRow[],
  rpcCalls: [] as Array<{ name: string; args: Record<string, unknown> }>,
  failNextInsert: false,
};

const STAGING_ID = "11111111-1111-1111-1111-111111111111";

beforeEach(() => {
  state.rows = [];
  state.rpcCalls = [];
  state.failNextInsert = false;
  vi.mocked(getSupabaseClient).mockReturnValue({
    rpc: (name: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ name, args });
      return Promise.resolve({
        data: name === "begin_adventure_staging" ? STAGING_ID : null,
        error: null,
      });
    },
    from: () => ({
      insert: (row: InsertedRow) => {
        if (state.failNextInsert) {
          state.failNextInsert = false;
          return Promise.resolve({
            data: null,
            error: { message: "insert refused" },
          });
        }
        state.rows.push(row);
        return Promise.resolve({ data: null, error: null });
      },
    }),
  } as unknown as ReturnType<typeof getSupabaseClient>);
});

import {
  discardStaging,
  stageDocument,
  STAGING_REQUEST_CAP_BYTES,
} from "./stageAdventureDocument";

describe("splitPreparedDocument (#823)", () => {
  it("stays under a 64 KB cap, sections first, oversize section joined whole", () => {
    const prepared = fixturePrepared();
    const cap = 64 * 1024;

    const parts = splitPreparedDocument(prepared, cap);

    expect(parts.length).toBeGreaterThan(3);
    for (const part of parts) {
      expect(byteLength(part)).toBeLessThanOrEqual(cap);
    }
    expect(parts[0]?.kind).toBe("header");
    const kinds = parts.map((part) => part.kind);
    const firstItems = kinds.indexOf("items");
    const lastSection = kinds.lastIndexOf("book-section");
    expect(lastSection).toBeGreaterThanOrEqual(0);
    expect(firstItems).toBeGreaterThan(lastSection);

    const assembled = assembleStagedParts(parts);
    expect(assembled).toEqual(prepared);
    expect(
      assembled.books[0]?.sections[1]?.markdown.length
    ).toBeGreaterThan(200_000);
  });

  it("keeps the real request cap at or under 1 MB", () => {
    expect(STAGING_REQUEST_CAP_BYTES).toBeLessThanOrEqual(1024 * 1024);
    expect(STAGING_REQUEST_CAP_BYTES).toBeGreaterThan(0);
  });
});

describe("stageDocument (#823)", () => {
  it("begins a staging and inserts every part under the cap in order", async () => {
    const prepared = fixturePrepared();
    const cap = 64 * 1024;

    const stagingId = await stageDocument("playset-1", prepared, { cap });

    expect(stagingId).toBe(STAGING_ID);
    expect(state.rpcCalls[0]).toEqual({
      name: "begin_adventure_staging",
      args: { p_playset_id: "playset-1" },
    });
    expect(state.rows.length).toBeGreaterThan(3);
    state.rows.forEach((row, index) => {
      expect(row.staging_id).toBe(STAGING_ID);
      expect(row.playset_id).toBe("playset-1");
      expect(row.part_number).toBe(index);
      expect(byteLength(row)).toBeLessThanOrEqual(cap);
    });
    expect(state.rows[0]?.kind).toBe("header");
    const kinds = state.rows.map((row) => row.kind);
    expect(kinds.indexOf("items")).toBeGreaterThan(
      kinds.lastIndexOf("book-section")
    );

    const parts: StagedPartRow[] = state.rows.map((row) => ({
      part_number: row.part_number,
      kind: row.kind as StagedPartRow["kind"],
      content: row.content as StagedPartRow["content"],
    }));
    expect(assembleStagedParts(parts)).toEqual(prepared);
  });

  it("discardStaging asks the database to discard the staging", async () => {
    await discardStaging(STAGING_ID);

    expect(state.rpcCalls).toEqual([
      {
        name: "discard_adventure_staging",
        args: { p_staging_id: STAGING_ID },
      },
    ]);
  });

  it("fails when an insert is refused", async () => {
    state.failNextInsert = true;

    await expect(
      stageDocument("playset-1", fixturePrepared(), { cap: 64 * 1024 })
    ).rejects.toThrow(/insert refused/);
  });
});
