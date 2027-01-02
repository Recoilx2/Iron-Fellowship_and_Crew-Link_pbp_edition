/**
 * The prepared adventure document (#823) and the pure split into
 * staged parts: the adventure document after the browser's prepare
 * step, staged under one request cap so no single request carries
 * the parts with it — the one transactional apply later names the
 * staging and reads it back through `staged_document`.
 *
 * Against the adventure document (`adventureDocument.ts`) the
 * prepared shape replaces what the prepare step resolves: each book
 * is its sections from the book splitter (#797) instead of a file
 * path, each picture is its stored file facts (the
 * `playset_pictures` record) instead of a package path, and the
 * place, NPC and lore notes are note content — the stored Yjs bytes
 * as base64, the JSON form the old playset export already writes —
 * instead of Markdown strings.
 *
 * Pure and dependency-free, shared between the browser and the
 * server functions, and importable by plain Node (relative `.ts`
 * imports, erasable types only). The split is the one place that
 * decides part order and sizes; the SQL assembler
 * (`staged_document`) reassembles a staging's parts by this same
 * layout, and the live test proves the two agree.
 */
import type {
  AdventureHeaderDocument,
  ChapterDocument,
  HandoutDocument,
  LoreDocument,
  NpcDocument,
  PictureKind,
  PlaceDocument,
  TableDocument,
  ThreatDocument,
} from "./adventureDocument.ts";
import type { BookSection } from "./bookSplitter.ts";

/** Stored note bytes (a Yjs update) as base64 — the JSON form of a note. */
export type PreparedNoteContent = string;

/** A book after the splitter: its sections in book order. */
export interface PreparedBookDocument {
  key: string;
  title: string;
  sections: BookSection[];
}

/**
 * A picture after its bytes are stored: the file facts of its
 * `playset_pictures` record plus the document's caption, tags, kind
 * and hidden flag.
 */
export interface PreparedPictureDocument {
  key: string;
  caption: string;
  tags: string[];
  kind: PictureKind;
  hidden: boolean;
  storageName: string;
  previewName?: string | null;
  digest: string;
  originalFileName: string;
  packagePath: string;
  mimeType: string;
  sizeBytes: number;
  width?: number | null;
  height?: number | null;
}

/** A place whose notes are note content instead of Markdown. */
export type PreparedPlaceDocument = Omit<
  PlaceDocument,
  "description" | "gmNotes"
> & {
  publicNoteContent: PreparedNoteContent;
  gmNoteContent: PreparedNoteContent;
};

/** An NPC whose notes are note content instead of Markdown. */
export type PreparedNpcDocument = Omit<
  NpcDocument,
  "description" | "gmNotes"
> & {
  publicNoteContent: PreparedNoteContent;
  gmNoteContent: PreparedNoteContent;
};

/** A lore entry whose notes are note content instead of Markdown. */
export type PreparedLoreDocument = Omit<
  LoreDocument,
  "text" | "gmNotes"
> & {
  publicNoteContent: PreparedNoteContent;
  gmNoteContent: PreparedNoteContent;
};

/**
 * The adventure document after the prepare step, ready to stage. Its
 * header holds only the fields the document overwrites: package import
 * and the builder's draft fill it whole, while a document that adds one
 * thing to an existing adventure (a source book, #848) leaves it empty,
 * so the apply writes no header field at all.
 */
export interface PreparedDocument {
  formatVersion: 1;
  generator?: string;
  adventure: Partial<AdventureHeaderDocument>;
  books: PreparedBookDocument[];
  pictures: PreparedPictureDocument[];
  places: PreparedPlaceDocument[];
  npcs: PreparedNpcDocument[];
  lore: PreparedLoreDocument[];
  tables: TableDocument[];
  handouts: HandoutDocument[];
  threats: ThreatDocument[];
  chapters: ChapterDocument[];
}

/** What one staged part holds, as its row's `kind` column records. */
export type StagedPartKind = "header" | "book-section" | "items";

/** The header part: the header fields the document carries, and each book's key and title. */
export interface StagedHeaderContent {
  kind: "header";
  formatVersion: 1;
  generator?: string;
  adventure: Partial<AdventureHeaderDocument>;
  books: Array<{ key: string; title: string }>;
}

/** One chunk of a book section's Markdown; chunks join in part order. */
export interface StagedBookSectionContent {
  kind: "book-section";
  bookKey: string;
  section: {
    key: string;
    heading: string;
    level: number;
    position: number;
  };
  chunkIndex: number;
  chunkCount: number;
  chunk: string;
}

/** One batch of the document's items, every list in document order. */
export interface StagedItemsContent {
  kind: "items";
  pictures: PreparedPictureDocument[];
  places: PreparedPlaceDocument[];
  npcs: PreparedNpcDocument[];
  lore: PreparedLoreDocument[];
  tables: TableDocument[];
  handouts: HandoutDocument[];
  threats: ThreatDocument[];
  chapters: ChapterDocument[];
}

/** The JSON content of one staged part, by what it holds. */
export type StagedPartContent =
  | StagedHeaderContent
  | StagedBookSectionContent
  | StagedItemsContent;

/** One staged part as split: its number, what it holds, its JSON. */
export interface StagedPart {
  part_number: number;
  kind: StagedPartKind;
  content: StagedPartContent;
}

/** One staged part as read back from its rows, for assembling. */
export interface StagedPartRow {
  part_number: number;
  kind: StagedPartKind;
  content: StagedPartContent;
}

const encoder = new TextEncoder();

function jsonByteLength(value: unknown): number {
  return encoder.encode(JSON.stringify(value)).length;
}

/**
 * The longest prefix of `text` whose JSON encoding fits in `budget`
 * bytes, never ending between the halves of a surrogate pair (the
 * chunk crosses JSON storage, which keeps whole characters).
 */
function longestFittingPrefix(text: string, budget: number): string {
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.floor((low + high + 1) / 2);
    if (jsonByteLength(text.slice(0, mid)) <= budget) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  let end = low;
  const lastCode = text.charCodeAt(end - 1);
  if (end > 0 && lastCode >= 0xd800 && lastCode <= 0xdbff) {
    end -= 1;
  }
  return text.slice(0, end);
}

/**
 * Splits one section's Markdown into chunks that each keep the part
 * holding them under `cap` bytes of JSON. The overhead is measured
 * with widest-case numbers, so a real part (whose chunk index and
 * count are no wider) always fits.
 */
function sectionChunks(
  bookKey: string,
  section: BookSection,
  cap: number
): string[] {
  if (section.markdown === "") return [""];
  const chunks: string[] = [];
  let rest = section.markdown;
  while (rest !== "") {
    const template: StagedPart = {
      part_number: 999_999_999,
      kind: "book-section",
      content: {
        kind: "book-section",
        bookKey,
        section: {
          key: section.key,
          heading: section.heading,
          level: section.level,
          position: section.position,
        },
        chunkIndex: 999_999,
        chunkCount: 999_999,
        chunk: "",
      },
    };
    const budget = cap - jsonByteLength(template);
    if (budget <= 0) {
      throw new Error(
        `the request cap of ${cap} bytes is too small to stage a book section`
      );
    }
    const chunk = longestFittingPrefix(rest, budget);
    if (chunk === "") {
      throw new Error(
        `the request cap of ${cap} bytes is too small to stage a book section`
      );
    }
    chunks.push(chunk);
    rest = rest.slice(chunk.length);
  }
  return chunks;
}

function emptyItems(): StagedItemsContent {
  return {
    kind: "items",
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

function itemsIsEmpty(items: StagedItemsContent): boolean {
  return (
    items.pictures.length === 0 &&
    items.places.length === 0 &&
    items.npcs.length === 0 &&
    items.lore.length === 0 &&
    items.tables.length === 0 &&
    items.handouts.length === 0 &&
    items.threats.length === 0 &&
    items.chapters.length === 0
  );
}

/**
 * Splits a prepared document into staged parts, each part's JSON at
 * most `cap` bytes: the header first, then each book's sections
 * (an oversize section chunked across consecutive parts), then the
 * items in batches. A single item that cannot fit under the cap on
 * its own is refused — items are not split, only sections are.
 */
export function splitPreparedDocument(
  prepared: PreparedDocument,
  cap: number
): StagedPart[] {
  const parts: StagedPart[] = [];
  const addPart = (content: StagedPartContent): void => {
    const part: StagedPart = {
      part_number: parts.length,
      kind: content.kind,
      content,
    };
    if (jsonByteLength(part) > cap) {
      throw new Error(
        `a staged ${content.kind} part does not fit under the ${cap}-byte cap`
      );
    }
    parts.push(part);
  };

  addPart({
    kind: "header",
    formatVersion: prepared.formatVersion,
    ...(prepared.generator !== undefined
      ? { generator: prepared.generator }
      : {}),
    adventure: prepared.adventure,
    books: prepared.books.map((book) => ({
      key: book.key,
      title: book.title,
    })),
  });

  for (const book of prepared.books) {
    for (const section of book.sections) {
      const chunks = sectionChunks(book.key, section, cap);
      chunks.forEach((chunk, chunkIndex) => {
        addPart({
          kind: "book-section",
          bookKey: book.key,
          section: {
            key: section.key,
            heading: section.heading,
            level: section.level,
            position: section.position,
          },
          chunkIndex,
          chunkCount: chunks.length,
          chunk,
        });
      });
    }
  }

  const lists: Array<{
    list: keyof Omit<StagedItemsContent, "kind">;
    items: readonly unknown[];
  }> = [
    { list: "pictures", items: prepared.pictures },
    { list: "places", items: prepared.places },
    { list: "npcs", items: prepared.npcs },
    { list: "lore", items: prepared.lore },
    { list: "tables", items: prepared.tables },
    { list: "handouts", items: prepared.handouts },
    { list: "threats", items: prepared.threats },
    { list: "chapters", items: prepared.chapters },
  ];
  let items = emptyItems();
  const flushItems = (): void => {
    if (itemsIsEmpty(items)) return;
    addPart(items);
    items = emptyItems();
  };
  for (const { list, items: listItems } of lists) {
    for (const item of listItems) {
      const candidate: StagedItemsContent = {
        ...items,
        [list]: [...items[list], item],
      };
      const candidateBytes = jsonByteLength({
        part_number: 999_999_999,
        kind: "items",
        content: candidate,
      } satisfies StagedPart);
      if (candidateBytes > cap) {
        flushItems();
        const alone: StagedItemsContent = {
          ...emptyItems(),
          [list]: [item],
        };
        if (
          jsonByteLength({
            part_number: 999_999_999,
            kind: "items",
            content: alone,
          } satisfies StagedPart) > cap
        ) {
          throw new Error(
            `one ${list} item does not fit under the ${cap}-byte cap`
          );
        }
        items = alone;
      } else {
        items = candidate;
      }
    }
  }
  flushItems();

  return parts;
}

/**
 * Reassembles staged parts (in any order) into the prepared
 * document: split sections joined from their chunks in part order,
 * item batches concatenated. The JavaScript mirror of the SQL
 * `staged_document` assembler; the live test proves they agree.
 */
export function assembleStagedParts(
  rows: readonly StagedPartRow[]
): PreparedDocument {
  const ordered = [...rows].sort((a, b) => a.part_number - b.part_number);
  const header = ordered.find(
    (row): row is StagedPartRow & { content: StagedHeaderContent } =>
      row.content.kind === "header"
  )?.content;
  if (!header) {
    throw new Error("the staged parts have no header part");
  }

  const books: PreparedBookDocument[] = header.books.map((book) => {
    const bySection = new Map<string, BookSection>();
    for (const row of ordered) {
      const content = row.content;
      if (content.kind !== "book-section" || content.bookKey !== book.key) {
        continue;
      }
      const existing = bySection.get(content.section.key);
      if (existing) {
        existing.markdown += content.chunk;
      } else {
        bySection.set(content.section.key, {
          ...content.section,
          markdown: content.chunk,
        });
      }
    }
    return {
      key: book.key,
      title: book.title,
      sections: [...bySection.values()].sort(
        (a, b) => a.position - b.position
      ),
    };
  });

  const items = emptyItems();
  for (const row of ordered) {
    const content = row.content;
    if (content.kind !== "items") continue;
    items.pictures.push(...content.pictures);
    items.places.push(...content.places);
    items.npcs.push(...content.npcs);
    items.lore.push(...content.lore);
    items.tables.push(...content.tables);
    items.handouts.push(...content.handouts);
    items.threats.push(...content.threats);
    items.chapters.push(...content.chapters);
  }

  return {
    formatVersion: header.formatVersion,
    ...(header.generator !== undefined
      ? { generator: header.generator }
      : {}),
    adventure: header.adventure,
    books,
    pictures: items.pictures,
    places: items.places,
    npcs: items.npcs,
    lore: items.lore,
    tables: items.tables,
    handouts: items.handouts,
    threats: items.threats,
    chapters: items.chapters,
  };
}
