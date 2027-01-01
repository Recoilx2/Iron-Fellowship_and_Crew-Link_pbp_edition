import {
  numberedKey,
  slugKey,
  splitBook,
  type BookProblem,
  type BookSection,
} from "../../../supabase/functions/shared/bookSplitter.ts";
import type { PreparedDocument } from "../../../supabase/functions/shared/preparedDocument.ts";
import { applyStagedDocument } from "./applyAdventureDocument";
import { stageDocument, discardStaging } from "./stageAdventureDocument";

/**
 * Adding or replacing one source book from a Markdown file (#848,
 * spec #708, user story 12): the adventure page's "Add source book"
 * and "Replace", which take a dropped or picked file the way package
 * import does — split it, stage the sections first under the one
 * request cap, then apply a document holding only that book — so no
 * section is ever written straight to its table, and a book whose key
 * the adventure already has is replaced under that same key, leaving
 * every scene's passage link resolvable by section key.
 *
 * A splitter problem (a repeated explicit key, an invalid one) comes
 * back as data with its line numbers and stages nothing, because the
 * creator has to fix the file; a staging or apply failure throws after
 * discarding the staging, so the caller shows the generic message with
 * its "ref:" and nothing is left behind (the apply itself writes
 * nothing when it refuses).
 */

/** The largest source book file the picker and the drop target accept: 5 MB. */
export const SOURCE_BOOK_MAX_BYTES = 5 * 1024 * 1024;

/** That limit in words, for the drop target's size refusal. */
export const SOURCE_BOOK_MAX_LABEL = "5 MB";

/** The file types a source book may be: Markdown or plain text. */
export const SOURCE_BOOK_ACCEPT = ".md,.markdown,.txt,text/markdown,text/plain";

/** What the drop target calls the refused file: "That file is 6 MB; ...". */
export const SOURCE_BOOK_SUBJECT_NOUN = "file";

/** How the drop target names what it accepts, in its type refusal. */
export const SOURCE_BOOK_ACCEPT_DESCRIPTION = "a Markdown or text file";

/** One book to write: the adventure, its key and title, and its text. */
export interface SourceBookDraft {
  playsetId: string;
  /** The book's key: the replacement's own, or the one made from the title. */
  key: string;
  title: string;
  /** The file's text, as read from the dropped or picked file. */
  text: string;
}

/** What the save did: the book it wrote, or the problems that stopped it. */
export type SaveSourceBookResult =
  | {
      status: "saved";
      key: string;
      title: string;
      sectionCount: number;
    }
  | { status: "problems"; problems: BookProblem[] };

/**
 * The three steps the save goes through, so a unit test can fake them:
 * the staging under the request cap (#823), the one transactional apply
 * (#824) and the discard that a failed apply leaves to the caller.
 */
export interface SourceBookStaging {
  stage: (playsetId: string, prepared: PreparedDocument) => Promise<string>;
  apply: (params: {
    playsetId: string;
    stagingId: string;
  }) => Promise<unknown>;
  discard: (stagingId: string) => Promise<void>;
}

const realStaging: SourceBookStaging = {
  stage: (playsetId, prepared) => stageDocument(playsetId, prepared),
  apply: (params) =>
    applyStagedDocument({
      playsetId: params.playsetId,
      stagingId: params.stagingId,
    }),
  discard: (stagingId) => discardStaging(stagingId),
};

/**
 * The document holding one book and nothing else. Its header is empty
 * on purpose: the apply overwrites only the header fields a document
 * carries, so an empty one leaves the adventure's name, description,
 * introduction, suggested ruleset and content filter exactly as they
 * are, and every other kind's list is empty, so the apply's other steps
 * add nothing.
 */
function bookOnlyDocument(
  key: string,
  title: string,
  sections: BookSection[]
): PreparedDocument {
  return {
    formatVersion: 1,
    adventure: {},
    books: [{ key, title, sections }],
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

/**
 * Writes one source book from its text: splits it with the one book
 * splitter (#797), and, when the split has no problem, stages its
 * sections under the request cap and applies the document holding only
 * that book. A book whose key the adventure already has is replaced
 * under that key. A failed staging or apply discards the staging and
 * rethrows, so the caller shows the generic message and its "ref:".
 */
export async function saveSourceBook(
  draft: SourceBookDraft,
  staging: SourceBookStaging = realStaging
): Promise<SaveSourceBookResult> {
  const { sections, problems } = splitBook(draft.text, {
    title: draft.title,
  });
  if (problems.length > 0) {
    return { status: "problems", problems };
  }

  let stagingId: string | undefined;
  try {
    stagingId = await staging.stage(
      draft.playsetId,
      bookOnlyDocument(draft.key, draft.title, sections)
    );
    await staging.apply({ playsetId: draft.playsetId, stagingId });
  } catch (error) {
    if (stagingId !== undefined) {
      // The apply wrote nothing; its staging is the only thing left to
      // clear. A failed discard must not hide the failure that caused
      // it, so it is swallowed.
      await staging.discard(stagingId).catch(() => {});
    }
    throw error;
  }

  return {
    status: "saved",
    key: draft.key,
    title: draft.title,
    sectionCount: sections.length,
  };
}

/**
 * The title a book starts with: its first heading, else its file's name
 * without the extension. The heading comes through the book splitter, so
 * a `{#key}`, a closing run of `#` and a line inside a fenced code block
 * are all read as the split reads them; a file with no heading keeps its
 * name, which is what a headingless book reads as anyway.
 */
export function sourceBookTitleFrom(fileName: string, text: string): string {
  const { sections } = splitBook(text, { title: "" });
  const heading = sections.find(
    (section) => section.level > 0 && section.heading.trim() !== ""
  );
  if (heading) {
    return heading.heading.trim();
  }
  const name = fileName
    .replace(/^.*[\\/]/, "")
    .replace(/\.[^.]+$/, "")
    .trim();
  return name !== "" ? name : fileName;
}

/**
 * The key a new book takes: made from its title by the key rule
 * (package format section 4, the same rule sections and item keys use)
 * and numbered when another book of the adventure already has it. A
 * replacement keeps the key it already had instead, so passage links
 * resolve again.
 */
export function sourceBookKeyFor(
  title: string,
  takenKeys: Iterable<string>
): string {
  return numberedKey(slugKey(title), new Set(takenKeys));
}
