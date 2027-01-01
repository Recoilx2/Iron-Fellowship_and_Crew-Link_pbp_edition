import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The apply's step for source books (#837, spec #708): the staged
// document's books (key, title, sections already joined by the
// assembler) land at position 100, after scenes. A book whose key
// the adventure already has is replaced -- its sections deleted and
// the new ones written under the same key -- and the book's size is
// the total byte length of its sections' Markdown. This static test
// pins the step's position and invoker setting, its caller and shape
// refusals, the replace-by-key writes and its grants; the live test
// (applyBooks.live.test.ts) proves the apply itself.
const FILE = "20270302220000_apply_books.sql";

// A missing migration reads as empty text, so a revert fails these
// tests on their assertions rather than on the read itself.
const text = () => {
  try {
    return readFileSync(join(dir, FILE), "utf8");
  } catch {
    return "";
  }
};

// The slice of the migration defining one function, from its CREATE
// FUNCTION line up to the next CREATE FUNCTION (or end of file).
const functionSection = (sql, qualifiedName) => {
  const marker = `FUNCTION ${qualifiedName}`;
  const start = sql.indexOf(marker);
  assert.ok(start >= 0, `${qualifiedName} is not defined`);
  const rest = sql.slice(start + marker.length);
  const next = rest.search(/CREATE (?:OR REPLACE )?FUNCTION (?:public|private)\./);
  return next >= 0 ? rest.slice(0, next) : rest;
};

describe("apply books migration (#837)", () => {
  it("is the agreed file and sorts after every migration landed before it", () => {
    assert.match(FILE, /^\d{14}_apply_books\.sql$/);
    const stamp = FILE.slice(0, 14);
    for (const predecessor of [
      "20270301170000_apply_adventure_document.sql",
      "20270301150000_adventure_books.sql",
      "20270301160000_adventure_staging.sql",
      "20270301180000_apply_pictures.sql",
      // The handouts and threats steps (#869) and the chapters and
      // scenes steps (#870), which landed on the batch beside this
      // one, and #866's scene proposals, which landed last of all.
      "20270301200000_apply_handouts_threats.sql",
      "20270301210000_apply_chapters_scenes.sql",
      "20270301235900_scene_proposals.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${FILE} does not sort after ${predecessor}`
      );
    }
  });

  it("lists the books step at position 100, after scenes", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO private\.adventure_apply_steps \(position, kind, function_name\) VALUES\s*\(\s*100\s*,\s*'books'\s*,\s*'apply_document_books'\s*\)\s*ON CONFLICT \(position\) DO UPDATE\s+SET kind = EXCLUDED\.kind,\s*function_name = EXCLUDED\.function_name/i,
      "the books step is not listed at position 100 in the apply step list"
    );
  });

  it("apply_document_books is an invoker step returning the ids map, reading the document's books", () => {
    const section = functionSection(text(), "private.apply_document_books");
    assert.match(
      section,
      /^\(\s*pid text,\s*document jsonb,\s*ids jsonb\s*\)\s*RETURNS jsonb\s*LANGUAGE plpgsql\s*SECURITY INVOKER\s*SET search_path = ''/i,
      "apply_document_books is not an invoker (pid, document, ids) -> jsonb step"
    );
    assert.match(
      section,
      /document -> 'books'/i,
      "apply_document_books does not read the document's books list"
    );
    assert.ok(
      !/SECURITY DEFINER/i.test(section),
      "the books step must run with the caller's own access"
    );
  });

  it("checks the caller from auth.uid() with 42501 and bad shapes with 23514", () => {
    const section = functionSection(text(), "private.apply_document_books");
    assert.match(section, /auth\.uid\(\)/i);
    assert.match(section, /ERRCODE = '42501'/i);
    assert.match(section, /ERRCODE = '23514'/i);
  });

  it("replaces a book whose key exists: sections deleted, book kept under its key, new sections and size written", () => {
    const section = functionSection(text(), "private.apply_document_books");
    assert.match(
      section,
      /DELETE FROM public\.playset_book_sections\s+WHERE book_id =/i,
      "a replaced book's sections are not deleted first"
    );
    assert.match(
      section,
      /UPDATE public\.playset_books[\s\S]*?WHERE id =/i,
      "an existing book is not kept and updated under its key"
    );
    assert.match(
      section,
      /INSERT INTO public\.playset_books\s*\(\s*playset_id,\s*key,\s*title,\s*sort_order,\s*size_bytes\s*\)/i,
      "a new book is not inserted with key, title, order and size"
    );
    assert.match(
      section,
      /INSERT INTO public\.playset_book_sections\s*\(\s*book_id,\s*key,\s*heading,\s*level,\s*position,\s*markdown\s*\)/i,
      "sections are not written with key, heading, level, position and Markdown"
    );
    assert.match(
      section,
      /octet_length\(/i,
      "the book's size is not the byte length of its sections' Markdown"
    );
    assert.match(
      section,
      /size_bytes/i,
      "the book's size_bytes is never written"
    );
  });

  it("grants execution to signed-in users only, revoked from PUBLIC and anon", () => {
    const sql = text();
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.apply_document_books\(text, jsonb, jsonb\) FROM PUBLIC, anon;\s*GRANT EXECUTE ON FUNCTION private\.apply_document_books\(text, jsonb, jsonb\) TO authenticated/i,
      "apply_document_books is not granted to signed-in users only"
    );
    assert.ok(
      !/GRANT[^;]*\b(anon|PUBLIC)\b[^;]*ON FUNCTION/i.test(sql),
      "a function is granted to anon or PUBLIC"
    );
  });
});
