/**
 * The one book splitter (#797, section 6 of docs/adventure-package.md):
 * a Markdown source book is split at its ATX headings into keyed
 * sections, and the sections join back to the cleaned book exactly.
 * Pure and dependency-free, shared between the browser and the server
 * functions, and importable by plain Node (relative `.ts` imports only,
 * erasable types only) so Spec 3's outside-route helper can run it too.
 * Problems come back as data with line numbers, never thrown.
 */

/** One section of a split book, in book order. */
export interface BookSection {
  /** The section's key: `start` for a preface, else the heading's key. */
  key: string;
  /** The heading text (no leading `#`s, no closing run, no `{#key}`). */
  heading: string;
  /** The heading level, 1-6; 0 for the `start` section. */
  level: number;
  /** The section's position in the book, 0-based. */
  position: number;
  /** The section's Markdown, heading line included; joins byte for byte. */
  markdown: string;
}

/** A problem found while splitting, named by its 1-based line number. */
export interface BookProblem {
  line: number;
  message: string;
}

/** What `splitBook` returns: the sections, and any problems as data. */
export interface SplitBookResult {
  sections: BookSection[];
  problems: BookProblem[];
}

/** The options `splitBook` reads. */
export interface SplitBookOptions {
  /** The book's title; the `start` section (if any) carries it as heading. */
  title: string;
}

/**
 * Cleans a book's text for storage: a leading byte-order mark is dropped
 * and Windows (CRLF) and old Mac (CR) line endings become line feeds.
 */
export function cleanBookText(text: string): string {
  return text
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
}

/**
 * The key rule without numbering (package format section 6, steps 2-3):
 * formatting marks go (link text and image alt text kept), accented
 * letters lose their accents, everything is lowercased, each run of
 * characters outside `a-z0-9` becomes one hyphen, end hyphens are
 * dropped, the result is cut to 64 characters (a trailing hyphen dropped
 * again), and an empty result becomes `section`. Also the item key rule:
 * the old-zip upgrade and the export make item keys with this.
 */
export function slugKey(text: string): string {
  const plain = text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/!\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/[*_`]/g, "");
  const slug = plain
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/, "");
  return slug === "" ? "section" : slug;
}

/**
 * The numbering helper for keys within one kind: the key itself when it
 * is free, otherwise `key-2`, `key-3` and so on, whichever is free
 * first. The caller adds the result to `taken`.
 */
export function numberedKey(key: string, taken: ReadonlySet<string>): string {
  if (!taken.has(key)) return key;
  for (let n = 2; ; n += 1) {
    const candidate = `${key}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Joins sections back to the cleaned book text, byte for byte. */
export function joinSections(
  sections: readonly { markdown: string }[]
): string {
  return sections.map((section) => section.markdown).join("");
}

interface Heading {
  /** 1-based line number of the heading line. */
  line: number;
  /** Character offset of the heading line's start in the cleaned text. */
  offset: number;
  level: number;
  /** Heading text with any `{#key}` removed. */
  text: string;
  /** The explicit key from a trailing `{#key}`, when present and valid. */
  explicitKey: string | null;
}

const HEADING_PATTERN = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
// A closing run of `#` at the end of a heading line (needs a space before
// it, so a word ending in `#` keeps its last character).
const CLOSING_HASHES = /[ \t]+#+$/;
// A valid key (package format section 4) in a trailing `{#key}`.
const EXPLICIT_KEY = /[ \t]*\{#([a-z0-9][a-z0-9-]*)\}$/;
const FENCE_OPENING = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSING = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

/** Reads one line as an ATX heading, or null when it is not one. */
function readHeading(line: string): {
  level: number;
  text: string;
  explicitKey: string | null;
} | null {
  const match = HEADING_PATTERN.exec(line);
  if (!match) return null;
  if (match[1] === undefined) return null;
  // Seven or more `#`s is not a heading; the pattern's `[ \t]`/end after
  // the run already refuses it, this keeps the level honest.
  const level = match[1].length;
  let text = (match[2] ?? "").replace(CLOSING_HASHES, "").trim();
  let explicitKey: string | null = null;
  const explicit = EXPLICIT_KEY.exec(text);
  if (explicit && explicit[1] !== undefined && explicit[1].length <= 64) {
    explicitKey = explicit[1];
    text = text.slice(0, explicit.index).trim();
  }
  return { level, text, explicitKey };
}

/**
 * Splits a Markdown book into sections at its ATX headings (one to six
 * `#`, up to three spaces of indent, outside fenced code blocks; a
 * closing run of `#` is dropped; underlined headings don't split). Each
 * section runs from its heading line to the next heading. Non-blank text
 * before the first heading (or a headingless book) is the `start`
 * section, keyed `start`, level 0, headed with the book's title.
 *
 * Keys (package format section 6): an explicit trailing `{#key}` wins
 * and is not shown in the heading text; a repeat is a problem naming
 * both headings' line numbers. Otherwise the key is `slugKey` of the
 * heading text. Explicit keys are reserved first; then in book order a
 * taken key gets `-2`, `-3` and so on, whichever is free first.
 */
export function splitBook(
  text: string,
  options: SplitBookOptions
): SplitBookResult {
  const cleaned = cleanBookText(text);
  const lines = cleaned.split("\n");

  const headings: Heading[] = [];
  let fenceCharacter: string | null = null;
  let fenceLength = 0;
  let offset = 0;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (fenceCharacter !== null) {
      const closing = FENCE_CLOSING.exec(line);
      if (
        closing &&
        closing[1]?.startsWith(fenceCharacter) &&
        closing[1].length >= fenceLength
      ) {
        fenceCharacter = null;
        fenceLength = 0;
      }
    } else {
      const opening = FENCE_OPENING.exec(line);
      const fence = opening?.[1];
      const info = opening?.[2] ?? "";
      if (fence && !(fence.startsWith("`") && info.includes("`"))) {
        fenceCharacter = fence.charAt(0);
        fenceLength = fence.length;
      } else {
        const heading = readHeading(line);
        if (heading) {
          headings.push({ line: index + 1, offset, ...heading });
        }
      }
    }
    offset += line.length + 1;
  }

  const problems: BookProblem[] = [];
  const explicitLines = new Map<string, number>();
  for (const heading of headings) {
    if (heading.explicitKey === null) continue;
    const firstLine = explicitLines.get(heading.explicitKey);
    if (firstLine === undefined) {
      explicitLines.set(heading.explicitKey, heading.line);
    } else {
      problems.push({
        line: heading.line,
        message:
          `Duplicate section key "${heading.explicitKey}" on lines ` +
          `${firstLine} and ${heading.line}.`,
      });
    }
  }

  // Explicit keys are reserved first, so a derived key that collides
  // with a later explicit key is the one that gets numbered.
  const taken = new Set<string>(explicitLines.keys());
  const sections: BookSection[] = [];
  const addSection = (
    key: string,
    heading: string,
    level: number,
    markdown: string
  ): void => {
    sections.push({ key, heading, level, position: sections.length, markdown });
  };

  const firstHeadingOffset = headings[0]?.offset ?? cleaned.length;
  const preface = cleaned.slice(0, firstHeadingOffset);
  if (/\S/.test(preface)) {
    addSection("start", options.title, 0, preface);
    taken.add("start");
  }

  for (let index = 0; index < headings.length; index += 1) {
    const heading = headings[index];
    if (!heading) continue;
    const end = headings[index + 1]?.offset ?? cleaned.length;
    const markdown = cleaned.slice(heading.offset, end);
    if (heading.explicitKey !== null) {
      addSection(heading.explicitKey, heading.text, heading.level, markdown);
    } else {
      const key = numberedKey(slugKey(heading.text), taken);
      taken.add(key);
      addSection(key, heading.text, heading.level, markdown);
    }
  }

  return { sections, problems };
}
