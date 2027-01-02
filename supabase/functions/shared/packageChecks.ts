/**
 * The package checks (#809, format section 10 step 3): the adventure
 * document and the package's files are checked together, and every
 * problem found is reported at once, naming the file, the item (by
 * kind and position, key and name) and the field. Nothing is written
 * until all of them pass; the warnings come back alongside and do
 * not stop an import.
 *
 * Pure, shared and importable by plain Node (relative `.ts` imports,
 * erasable types only), like the reader. `files` maps each package
 * path to its bytes, or to a reader carrying the file's first bytes
 * and total size — pictures are sniffed from those first bytes.
 * Books must be handed over whole: a head-only book is reported,
 * because its text, headings and passages cannot be checked from
 * its first bytes. A reference in the id form (`{ "id": ... }`)
 * names an item already stored in the adventure: these checks skip
 * resolving it and the apply step checks it.
 */
import type {
  AdventureDocument,
  AdventureReference,
  ChapterDocument,
  SceneDocument,
} from "./adventureDocument.ts";
import { splitBook } from "./bookSplitter.ts";
import { checkRanges } from "./randomTableRanges.ts";

/** The manifest's own path, named at the front of every problem. */
const MANIFEST_PATH = "adventure.json";

/** The most text a source book may carry (section 5.2). */
const MAX_BOOK_BYTES = 5 * 1024 * 1024;

/**
 * One package file as a caller hands it over: its bytes whole, or a
 * reader of its first bytes and size (enough to sniff a picture's
 * type and to weigh a book, not enough to read the book).
 */
export type PackageFileEntry =
  | Uint8Array
  | ArrayBuffer
  | string
  | {
      /** The file's bytes, whole. */
      bytes?: Uint8Array | ArrayBuffer | string;
      /** Only the file's first bytes (a reader's head). */
      firstBytes?: Uint8Array | ArrayBuffer;
      /** The file's total size in bytes, when only its head is given. */
      size?: number;
    };

/** A book already stored in the adventure, for passage checks. */
export interface PackageStoredBook {
  key: string;
  sectionKeys: readonly string[];
}

/** The options `checkPackage` reads. */
export interface CheckPackageOptions {
  /**
   * The adventure's stored books, consulted for scene passages when
   * the document itself has no books (Spec 3's drafts can point at a
   * book already stored).
   */
  storedBooks?: readonly PackageStoredBook[];
}

/** What `checkPackage` returns: every problem, and the warnings. */
export interface CheckPackageResult {
  problems: string[];
  warnings: string[];
}

interface NormalizedFile {
  /** The whole file, when the caller gave it whole. */
  fullBytes: Uint8Array | null;
  /** Bytes to sniff a picture type from: the whole file, else its head. */
  sniffBytes: Uint8Array;
  /** The file's total size in bytes. */
  size: number;
}

function toBytes(
  value: Uint8Array | ArrayBuffer | string | readonly number[],
): Uint8Array {
  if (typeof value === "string") return new TextEncoder().encode(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  // `Array.isArray` does not narrow a readonly array, so the loaded
  // bytes are what is left once the other shapes are ruled out.
  if (value instanceof Uint8Array) return value;
  return Uint8Array.from(value);
}

function normalizeFile(
  entry: PackageFileEntry,
): NormalizedFile {
  if (typeof entry === "string" || entry instanceof ArrayBuffer || entry instanceof Uint8Array) {
    const bytes = toBytes(entry);
    return { fullBytes: bytes, sniffBytes: bytes, size: bytes.length };
  }
  const whole = entry.bytes !== undefined ? toBytes(entry.bytes) : null;
  const head =
    whole ??
    (entry.firstBytes !== undefined ? toBytes(entry.firstBytes) : new Uint8Array());
  return {
    fullBytes: whole,
    sniffBytes: head,
    size: entry.size ?? whole?.length ?? head.length,
  };
}

function normalizeFiles(
  files:
    | ReadonlyMap<string, PackageFileEntry>
    | Readonly<Record<string, PackageFileEntry>>,
): Map<string, NormalizedFile> {
  const normalized = new Map<string, NormalizedFile>();
  const entries =
    files instanceof Map ? files.entries() : Object.entries(files);
  for (const [path, entry] of entries) {
    normalized.set(path, normalizeFile(entry));
  }
  return normalized;
}

/** The item's identifying words: `"key" (Name)`, each part when present. */
function itemLabel(item: {
  key?: string;
  name?: string;
  title?: string;
}): string {
  const key = item.key ? ` "${item.key}"` : "";
  const label = item.name || item.title;
  return `${key}${label ? ` (${label})` : ""}`;
}

function itemPrefix(
  path: string,
  item: { key?: string; name?: string; title?: string },
): string {
  return `${MANIFEST_PATH}: ${path}${itemLabel(item)}: `;
}

function scenePath(chapterIndex: number, sceneIndex: number): string {
  return `chapters[${chapterIndex}].scenes[${sceneIndex}]`;
}

/** The key a reference names, or null for the id form (skipped here). */
function referenceKey(reference: AdventureReference | undefined): string | null {
  return typeof reference === "string" ? reference : null;
}

/**
 * Whether a package path is safe to name: relative, forward slashes
 * only, and no `..` segment (section 2).
 */
function isSafePackagePath(path: string): boolean {
  if (path.length === 0) return false;
  if (path.startsWith("/") || path.startsWith("\\")) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(path)) return false;
  if (path.includes("\\")) return false;
  return !path.split("/").some((segment) => segment === "..");
}

/** The picture type sniffed from a file's first bytes, or null. */
function sniffedPictureType(
  bytes: Uint8Array,
): "png" | "jpeg" | "webp" | "gif" | "svg" | null {
  const startsWith = (expected: readonly number[], offset = 0): boolean =>
    expected.every((byte, index) => bytes[offset + index] === byte);
  if (
    startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  ) {
    return "png";
  }
  if (startsWith([0xff, 0xd8, 0xff])) return "jpeg";
  if (startsWith([0x52, 0x49, 0x46, 0x46]) && startsWith([0x57, 0x45, 0x42, 0x50], 8)) {
    return "webp";
  }
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 1024)));
  if (head.startsWith("GIF87a") || head.startsWith("GIF89a")) return "gif";
  const trimmed = head.replace(/^\uFEFF/, "").trimStart();
  if (
    trimmed.startsWith("<svg") ||
    (trimmed.startsWith("<?xml") && trimmed.includes("<svg"))
  ) {
    return "svg";
  }
  return null;
}

/** How far apart two keys are, counting one edit as one step. */
function editDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = row[0] ?? 0;
    row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const above = row[j] ?? 0;
      row[j] =
        a[i - 1] === b[j - 1]
          ? diagonal
          : Math.min(above, row[j - 1] ?? 0, diagonal) + 1;
      diagonal = above;
    }
  }
  return row[b.length] ?? 0;
}

/** The plain sentence for one random-table range problem (section 10). */
function tableProblemSentence(problem: string, die: number): string {
  const gap = /no row covers (\d+)(?:-(\d+))?/.exec(problem);
  if (gap) {
    return gap[2] !== undefined
      ? `rows leave ${gap[1]} to ${gap[2]} uncovered on a d${die}.`
      : `rows leave ${gap[1]} uncovered on a d${die}.`;
  }
  const overlap = /range ([\d-]+) overlaps/.exec(problem);
  if (overlap) {
    return `rows overlap: range ${overlap[1]} overlaps the ranges before it on a d${die}.`;
  }
  const lowered = problem.charAt(0).toLowerCase() + problem.slice(1);
  return problem.startsWith("Die size") ? lowered : `rows: ${lowered}`;
}

/**
 * Checks a whole package: keys unique within their kind, every
 * key-form reference resolving, no place inside itself, every named
 * file present with a safe path, pictures a supported type by
 * content, books UTF-8 and within size with no repeated explicit
 * section keys, every scene passage naming an existing book section,
 * every table covering its die exactly, every handout carrying text
 * or a picture, and every hex cell inside its sized map. Warnings
 * name files nobody names, pictures nothing uses, and book images
 * matching no picture.
 */
export function checkPackage(
  document: AdventureDocument,
  files:
    | ReadonlyMap<string, PackageFileEntry>
    | Readonly<Record<string, PackageFileEntry>>,
  options: CheckPackageOptions = {},
): CheckPackageResult {
  const problems: string[] = [];
  const warnings: string[] = [];
  const fileMap = normalizeFiles(files);

  const report = (message: string): void => {
    if (!problems.includes(message)) problems.push(message);
  };

  // Key sets per kind, built as duplicates are reported: the second
  // and later uses of a key are the problems.
  const keySets = new Map<string, Set<string>>();
  const claimKey = (kind: string, prefix: string, key: string): void => {
    let taken = keySets.get(kind);
    if (taken === undefined) {
      taken = new Set();
      keySets.set(kind, taken);
    }
    if (taken.has(key)) {
      report(`${prefix}key "${key}" is used more than once.`);
    } else {
      taken.add(key);
    }
  };
  const hasKey = (kind: string, key: string): boolean =>
    keySets.get(kind)?.has(key) ?? false;

  document.books.forEach((book, index) =>
    claimKey("books", itemPrefix(`books[${index}]`, book), book.key),
  );
  document.pictures.forEach((picture, index) =>
    claimKey("pictures", itemPrefix(`pictures[${index}]`, picture), picture.key),
  );
  document.places.forEach((place, index) =>
    claimKey("places", itemPrefix(`places[${index}]`, place), place.key),
  );
  document.npcs.forEach((npc, index) =>
    claimKey("npcs", itemPrefix(`npcs[${index}]`, npc), npc.key),
  );
  document.lore.forEach((entry, index) =>
    claimKey("lore", itemPrefix(`lore[${index}]`, entry), entry.key),
  );
  document.tables.forEach((table, index) =>
    claimKey("tables", itemPrefix(`tables[${index}]`, table), table.key),
  );
  document.handouts.forEach((handout, index) =>
    claimKey("handouts", itemPrefix(`handouts[${index}]`, handout), handout.key),
  );
  document.threats.forEach((threat, index) =>
    claimKey("threats", itemPrefix(`threats[${index}]`, threat), threat.key),
  );
  document.chapters.forEach((chapter, index) =>
    claimKey("chapters", itemPrefix(`chapters[${index}]`, chapter), chapter.key),
  );
  document.chapters.forEach((chapter, chapterIndex) => {
    chapter.scenes.forEach((scene, sceneIndex) => {
      claimKey(
        "scenes",
        itemPrefix(scenePath(chapterIndex, sceneIndex), scene),
        scene.key,
      );
    });
  });

  // The picture keys something in the package itself uses, for the
  // unused-picture warning.
  const usedPictureKeys = new Set<string>();
  const checkReference = (
    prefix: string,
    field: string,
    reference: AdventureReference | undefined,
    kind: string,
    kindLabel: string,
  ): void => {
    const key = referenceKey(reference);
    if (key === null) return;
    if (kind === "pictures") usedPictureKeys.add(key);
    if (!hasKey(kind, key)) {
      report(
        `${prefix}${field} names "${key}", but no ${kindLabel} has that key.`,
      );
    }
  };
  const checkReferenceList = (
    prefix: string,
    field: string,
    references: readonly AdventureReference[],
    kind: string,
    kindLabel: string,
  ): void => {
    for (const reference of references) {
      checkReference(prefix, field, reference, kind, kindLabel);
    }
  };

  document.places.forEach((place, index) => {
    const prefix = itemPrefix(`places[${index}]`, place);
    checkReference(prefix, "parent", place.parent, "places", "place");
    checkReferenceList(prefix, "pictures", place.pictures, "pictures", "picture");
    if (place.hexMap) {
      checkReference(
        prefix,
        "hexMap.background",
        place.hexMap.background,
        "pictures",
        "picture",
      );
      place.hexMap.cells.forEach((cell, cellIndex) => {
        checkReferenceList(
          prefix,
          `hexMap.cells[${cellIndex}].places`,
          cell.places,
          "places",
          "place",
        );
      });
    }
  });
  document.npcs.forEach((npc, index) => {
    const prefix = itemPrefix(`npcs[${index}]`, npc);
    checkReference(prefix, "lastSeenAt", npc.lastSeenAt, "places", "place");
    checkReferenceList(prefix, "pictures", npc.pictures, "pictures", "picture");
  });
  document.lore.forEach((entry, index) => {
    checkReferenceList(
      itemPrefix(`lore[${index}]`, entry),
      "pictures",
      entry.pictures,
      "pictures",
      "picture",
    );
  });
  document.handouts.forEach((handout, index) => {
    checkReference(
      itemPrefix(`handouts[${index}]`, handout),
      "picture",
      handout.picture,
      "pictures",
      "picture",
    );
  });
  document.threats.forEach((threat, index) => {
    checkReferenceList(
      itemPrefix(`threats[${index}]`, threat),
      "pictures",
      threat.pictures,
      "pictures",
      "picture",
    );
  });
  const checkScene = (scene: SceneDocument, prefix: string): void => {
    checkReferenceList(prefix, "npcs", scene.npcs, "npcs", "NPC");
    checkReferenceList(prefix, "places", scene.places, "places", "place");
    checkReferenceList(prefix, "handouts", scene.handouts, "handouts", "handout");
    checkReferenceList(prefix, "threats", scene.threats, "threats", "threat");
    checkReferenceList(prefix, "pictures", scene.pictures, "pictures", "picture");
  };
  document.chapters.forEach((chapter: ChapterDocument, chapterIndex) => {
    chapter.scenes.forEach((scene, sceneIndex) => {
      checkScene(scene, itemPrefix(scenePath(chapterIndex, sceneIndex), scene));
    });
  });

  // A place inside itself: walk each place's parent chain and report
  // the places that are part of a loop.
  const placeByKey = new Map<string, (typeof document.places)[number]>();
  for (const place of document.places) {
    if (!placeByKey.has(place.key)) placeByKey.set(place.key, place);
  }
  const cyclicPlaceKeys = new Set<string>();
  for (const place of document.places) {
    const chain: string[] = [];
    let current: string | null = referenceKey(place.parent);
    while (current !== null) {
      const seenAt = chain.indexOf(current);
      if (seenAt >= 0) {
        for (const key of chain.slice(seenAt)) cyclicPlaceKeys.add(key);
        break;
      }
      chain.push(current);
      const parent = placeByKey.get(current);
      current = parent ? referenceKey(parent.parent) : null;
    }
  }
  document.places.forEach((place, index) => {
    if (cyclicPlaceKeys.has(place.key)) {
      report(
        `${itemPrefix(`places[${index}]`, place)}parent makes this place its own ancestor.`,
      );
    }
  });

  // Every named file, with a safe path, present in the package.
  const namedFiles = new Set<string>();
  const checkNamedFile = (
    prefix: string,
    file: string,
  ): NormalizedFile | null => {
    namedFiles.add(file);
    if (!isSafePackagePath(file)) {
      report(
        `${prefix}the file path "${file}" is not safe: paths must be relative, use forward slashes, and have no ".." segments.`,
      );
      return null;
    }
    const found = fileMap.get(file);
    if (found === undefined) {
      report(`${prefix}the file ${file} is not in the package.`);
      return null;
    }
    return found;
  };

  // Per book, by position: a duplicated book key must not let one
  // book's file stand in for another's.
  const bookFiles: (NormalizedFile | null)[] = document.books.map((book, index) =>
    checkNamedFile(itemPrefix(`books[${index}]`, book), book.file),
  );
  document.pictures.forEach((picture, index) => {
    const found = checkNamedFile(
      itemPrefix(`pictures[${index}]`, picture),
      picture.file,
    );
    if (found === null) return;
    const type =
      /\.svg$/i.test(picture.file) ? "svg" : sniffedPictureType(found.sniffBytes);
    if (type === "svg") {
      report(
        `${picture.file}: SVG pictures aren't accepted; use PNG, JPEG, WebP or GIF.`,
      );
    } else if (type === null) {
      report(
        `${picture.file}: this file is not a PNG, JPEG, WebP or GIF picture.`,
      );
    }
  });

  // Books: UTF-8, within size, and the splitter's problems — while
  // collecting each book's section keys and images for later checks.
  const bookSectionKeys: (readonly string[] | null)[] = [];
  const bookImages = new Map<string, string[]>();
  const utf8Decoder = new TextDecoder("utf-8", { fatal: true });
  document.books.forEach((book, bookIndex) => {
    const found = bookFiles[bookIndex] ?? null;
    if (found === null) {
      bookSectionKeys[bookIndex] = null;
      return;
    }
    if (found.size > MAX_BOOK_BYTES) {
      report(`${book.file}: this book is more than 5 MB of text.`);
    }
    if (found.fullBytes === null) {
      report(
        `${book.file}: only the first bytes of this book are here, so its text cannot be checked.`,
      );
      bookSectionKeys[bookIndex] = null;
      return;
    }
    let text: string;
    try {
      text = utf8Decoder.decode(found.fullBytes);
    } catch {
      report(`${book.file}: this file is not valid UTF-8 text.`);
      bookSectionKeys[bookIndex] = null;
      return;
    }
    const split = splitBook(text, { title: book.title });
    for (const problem of split.problems) {
      const duplicate =
        /^Duplicate section key "(.+)" on lines (\d+) and (\d+)\.$/.exec(
          problem.message,
        );
      if (duplicate) {
        report(
          `${book.file}: two headings use the key "${duplicate[1]}" (lines ${duplicate[2]} and ${duplicate[3]}).`,
        );
      } else {
        report(`${book.file}: ${problem.message}`);
      }
    }
    bookSectionKeys[bookIndex] = split.sections.map(
      (section) => section.key,
    );
    const images: string[] = [];
    const imagePattern =
      /!\[[^\]]*\]\(\s*([^)\s]+)(?:\s+["'][^"']*["'])?\s*\)|<img[^>]+src\s*=\s*["']([^"']+)["']/gi;
    let match: RegExpExecArray | null;
    while ((match = imagePattern.exec(text)) !== null) {
      const target = match[1] ?? match[2];
      if (target !== undefined && !images.includes(target)) {
        images.push(target);
      }
    }
    bookImages.set(book.file, images);
  });

  // Scene passages: a book (named, or the only one there is) and a
  // section that exists in it, with a "did you mean" one edit away.
  const storedBooks = options.storedBooks ?? [];
  interface PassageBook {
    key: string;
    sectionKeys: readonly string[] | null;
  }
  const passageBooks: PassageBook[] =
    document.books.length > 0
      ? document.books.map((book, bookIndex) => ({
          key: book.key,
          sectionKeys: bookSectionKeys[bookIndex] ?? null,
        }))
      : storedBooks.map((book) => ({
          key: book.key,
          sectionKeys: book.sectionKeys,
        }));

  document.chapters.forEach((chapter, chapterIndex) => {
    chapter.scenes.forEach((scene, sceneIndex) => {
      const passage = scene.passage;
      if (passage === undefined) return;
      const prefix = itemPrefix(scenePath(chapterIndex, sceneIndex), scene);
      const namedBook = referenceKey(passage.book);
      if (passage.book !== undefined && namedBook === null) return;
      let book: PassageBook | undefined;
      if (namedBook !== null) {
        book = passageBooks.find((candidate) => candidate.key === namedBook);
        if (book === undefined) {
          report(
            `${prefix}passage.book names "${namedBook}", but no book has that key.`,
          );
          return;
        }
      } else if (passageBooks.length === 1) {
        book = passageBooks[0];
      } else if (passageBooks.length === 0) {
        report(
          `${prefix}passage names no book, and the package has no books for its section to be in.`,
        );
        return;
      } else {
        report(
          `${prefix}passage names no book, but the package has ${passageBooks.length} books.`,
        );
        return;
      }
      if (book === undefined || book.sectionKeys === null) return;
      if (!book.sectionKeys.includes(passage.section)) {
        const suggestion = book.sectionKeys.find(
          (candidate) => editDistance(candidate, passage.section) === 1,
        );
        report(
          `${prefix}passage section "${passage.section}" is not a heading in book "${book.key}"${suggestion !== undefined ? ` (did you mean "${suggestion}"?)` : ""}.`,
        );
      }
    });
  });

  // Tables cover their die exactly once, by the shared range check.
  document.tables.forEach((table, index) => {
    const checked = checkRanges({
      dieSize: table.die,
      rows: table.rows,
    });
    // The verdict carries a problem instead of `ok` when it is not
    // sound, which is how the union narrows.
    if ("problem" in checked) {
      report(
        `${itemPrefix(`tables[${index}]`, table)}${tableProblemSentence(checked.problem, table.die)}`,
      );
    }
  });

  // A handout needs text or a picture (an id-form picture counts).
  document.handouts.forEach((handout, index) => {
    if (!handout.text.trim() && handout.picture === undefined) {
      report(
        `${itemPrefix(`handouts[${index}]`, handout)}text or picture is required.`,
      );
    }
  });

  // A hex cell sits inside its map when the map gives its size; odd
  // rows hold one column fewer, as on the app's map.
  document.places.forEach((place, index) => {
    const hexMap = place.hexMap;
    if (hexMap === undefined) return;
    const { rows, cols } = hexMap;
    const sizeParts = [
      ...(rows !== undefined ? [`${rows} rows`] : []),
      ...(cols !== undefined ? [`${cols} cols`] : []),
    ];
    const sizeText =
      sizeParts.length > 0 ? ` (${sizeParts.join(", ")})` : "";
    hexMap.cells.forEach((cell, cellIndex) => {
      // A negative row or column counts from 0 (section 5.4), so it
      // is outside any map; the far edge only binds on a sized axis.
      const rowOutside =
        cell.row < 0 || (rows !== undefined && cell.row >= rows);
      const colOutside =
        cell.col < 0 ||
        (cols !== undefined &&
          cell.col >= cols - (cell.row % 2 === 1 ? 1 : 0));
      if (rowOutside || colOutside) {
        report(
          `${itemPrefix(`places[${index}]`, place)}hexMap.cells[${cellIndex}] row ${cell.row}, col ${cell.col} is outside the map${sizeText}.`,
        );
      }
    });
  });

  // Warnings never stop an import.
  for (const path of fileMap.keys()) {
    if (path !== MANIFEST_PATH && !namedFiles.has(path)) {
      warnings.push(`${path}: nothing in the package names this file.`);
    }
  }
  const bookImageFiles = new Set<string>();
  for (const images of bookImages.values()) {
    for (const image of images) bookImageFiles.add(image);
  }
  document.pictures.forEach((picture, index) => {
    if (
      !usedPictureKeys.has(picture.key) &&
      !bookImageFiles.has(picture.file)
    ) {
      warnings.push(
        `${itemPrefix(`pictures[${index}]`, picture)}this picture is not used anywhere.`,
      );
    }
  });
  const pictureFileNames = new Set(
    document.pictures.map((picture) => picture.file),
  );
  document.books.forEach((book) => {
    for (const image of bookImages.get(book.file) ?? []) {
      if (!pictureFileNames.has(image)) {
        warnings.push(
          `${book.file}: the image ${image} matches no picture in the package.`,
        );
      }
    }
  });

  return { problems, warnings };
}
