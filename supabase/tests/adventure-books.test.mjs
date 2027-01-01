import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Source books stored as heading sections (#834, spec #708):
// playset_books holds one row per book of an adventure (key unique
// within the adventure) and playset_book_sections one row per
// heading section (key unique within its book, cascade-deleted with
// the book and the adventure), each section carrying its Markdown
// and a weighted full-text column (heading weighted A above body
// text B) under a GIN index. Only the adventure's creator writes;
// the creator and a GM of a world whose adventure link names the
// adventure read, and no player or anyone else ever does -- the
// link rule is private.is_gm_of_world_using_playset (#811), so the
// linked GM keeps reading even when the adventure is made private
// again (#828). search_adventure_books is SECURITY INVOKER, so the
// row rules decide what it sees: English full text through
// websearch_to_tsquery, headings ranked above body text, snippets
// marked with [[ and ]] plain characters. This static test pins the
// tables, the weighted index, the unique keys, the row rules and
// the search function's settings; the live test
// (adventureBooks.live.test.ts) proves the behaviour with real
// tokens.
const FILE = "20270301150000_adventure_books.sql";

// A missing migration reads as empty text, so a revert fails these
// tests on their assertions rather than on the read itself.
const text = () => {
  try {
    return readFileSync(join(dir, FILE), "utf8");
  } catch {
    return "";
  }
};

// The slice of the migration defining one table, from its CREATE
// TABLE line up to the next CREATE TABLE (or end of file).
const tableSection = (sql, table) => {
  const marker = `CREATE TABLE IF NOT EXISTS public.${table}`;
  const start = sql.indexOf(marker);
  assert.ok(start >= 0, `${table} is not created`);
  const rest = sql.slice(start + marker.length);
  const next = rest.search(/CREATE TABLE IF NOT EXISTS (?:public|private)\./);
  return next >= 0 ? rest.slice(0, next) : rest;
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

describe("adventure books migration (#834)", () => {
  it("is the agreed file and sorts after the migrations it builds on", () => {
    assert.match(FILE, /^\d{14}_adventure_books\.sql$/);
    assert.ok(
      FILE.slice(0, 14) > "20270301140000",
      `${FILE} would run before the migrations it follows`
    );
  });

  it("creates playset_books with the book's columns hanging off its adventure, key unique within the adventure", () => {
    const section = tableSection(text(), "playset_books");
    assert.match(
      section,
      /playset_id text NOT NULL REFERENCES public\.playsets \(id\) ON DELETE CASCADE/i,
      "a book does not hang off its adventure with cascade delete"
    );
    assert.match(
      section,
      /key text NOT NULL/i,
      "a book has no key"
    );
    assert.match(
      section,
      /key ~ '\^\[a-z0-9\]\[a-z0-9-\]\{0,63\}\$'/i,
      "a book key breaks the key rules (lowercase letters, digits and hyphens, at most 64 characters)"
    );
    assert.match(section, /title text NOT NULL DEFAULT ''/i, "a book has no title");
    assert.match(
      section,
      /sort_order integer NOT NULL DEFAULT 0/i,
      "a book has no order"
    );
    assert.match(
      section,
      /size_bytes bigint NOT NULL DEFAULT 0/i,
      "a book has no size"
    );
    assert.match(
      section,
      /size_bytes >= 0/i,
      "a book's size is not fenced at zero"
    );
    assert.match(
      section,
      /UNIQUE\s*\(\s*playset_id\s*,\s*key\s*\)/i,
      "a book key is not unique within its adventure"
    );
  });

  it("creates playset_book_sections with the section's columns hanging off its book, key unique within the book", () => {
    const section = tableSection(text(), "playset_book_sections");
    assert.match(
      section,
      /book_id uuid NOT NULL REFERENCES public\.playset_books \(id\) ON DELETE CASCADE/i,
      "a section does not hang off its book with cascade delete"
    );
    assert.match(section, /key text NOT NULL/i, "a section has no key");
    assert.match(
      section,
      /key ~ '\^\[a-z0-9\]\[a-z0-9-\]\{0,63\}\$'/i,
      "a section key breaks the key rules"
    );
    assert.match(
      section,
      /heading text NOT NULL DEFAULT ''/i,
      "a section has no heading"
    );
    assert.match(
      section,
      /level integer NOT NULL DEFAULT 0/i,
      "a section has no heading level"
    );
    assert.match(
      section,
      /level >= 0 AND level <= 6/i,
      "a section's level is not fenced to the ATX heading levels (0 for the start section)"
    );
    assert.match(
      section,
      /position integer NOT NULL DEFAULT 0/i,
      "a section has no position"
    );
    assert.match(
      section,
      /markdown text NOT NULL DEFAULT ''/i,
      "a section carries no Markdown"
    );
    assert.match(
      section,
      /UNIQUE\s*\(\s*book_id\s*,\s*key\s*\)/i,
      "a section key is not unique within its book"
    );
  });

  it("weights the full-text column heading first (A) above Markdown text (B), English, generated and GIN-indexed", () => {
    const sql = text();
    const section = tableSection(sql, "playset_book_sections");
    assert.match(
      section,
      /search_vector tsvector GENERATED ALWAYS AS \(\s*setweight\(to_tsvector\('english',\s*heading\),\s*'A'\)\s*\|\|\s*setweight\(to_tsvector\('english',\s*markdown\),\s*'B'\)\s*\) STORED/i,
      "the full-text column is not a generated weighted vector: heading at A over Markdown at B, in English"
    );
    assert.match(
      sql,
      /CREATE INDEX IF NOT EXISTS playset_book_sections_search\s+ON public\.playset_book_sections USING gin \(search_vector\)/i,
      "the full-text column is not GIN-indexed"
    );
  });

  it("lets only the adventure's creator write books and sections", () => {
    const sql = text();
    for (const operation of ["INSERT", "UPDATE", "DELETE"]) {
      assert.match(
        sql,
        new RegExp(
          `CREATE POLICY "playset_books_${operation.toLowerCase()}_creator" ON public\\.playset_books\\s+FOR ${operation} TO authenticated[\\s\\S]*?private\\.is_playset_creator\\(playset_id\\)`,
          "i"
        ),
        `no creator-only ${operation} policy on playset_books`
      );
      assert.match(
        sql,
        new RegExp(
          `CREATE POLICY "playset_book_sections_${operation.toLowerCase()}_creator" ON public\\.playset_book_sections\\s+FOR ${operation} TO authenticated[\\s\\S]*?private\\.is_playset_creator\\(b\\.playset_id\\)`,
          "i"
        ),
        `no creator-only ${operation} policy on playset_book_sections (reached through its book)`
      );
    }
    // A linked GM reads but never writes: the helpers that name the
    // linked world appear in no write policy, on either table.
    for (const operation of ["INSERT", "UPDATE", "DELETE"]) {
      for (const table of ["playset_books", "playset_book_sections"]) {
        const marker = `"${table}_${operation.toLowerCase()}_creator"`;
        const write = sql.slice(
          sql.indexOf(marker),
          sql.indexOf(marker) + 500
        );
        assert.ok(
          write.length > 0 && sql.indexOf(marker) >= 0,
          `no ${operation} policy on ${table} to check`
        );
        assert.ok(
          !/is_gm_of_world_using_playset/.test(write),
          `the ${operation} policy on ${table} lets a linked GM write`
        );
      }
    }
  });

  it("lets the creator and a GM of a world linked to the adventure read, and no one else", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE POLICY "playset_books_select_creator_or_linked_gm" ON public\.playset_books\s+FOR SELECT TO authenticated USING \(\s*private\.is_playset_creator\(playset_id\)\s+OR\s+private\.is_gm_of_world_using_playset\(playset_id\)\s*\)/i,
      "book reads are not creator-or-linked-GM"
    );
    assert.match(
      sql,
      /CREATE POLICY "playset_book_sections_select_creator_or_linked_gm" ON public\.playset_book_sections\s+FOR SELECT TO authenticated USING \(\s*EXISTS \(\s*SELECT 1 FROM public\.playset_books b\s+WHERE b\.id = book_id\s+AND \(private\.is_playset_creator\(b\.playset_id\)\s+OR\s+private\.is_gm_of_world_using_playset\(b\.playset_id\)\)\s*\)\s*\)/i,
      "section reads are not creator-or-linked-GM through the section's book"
    );
    for (const table of ["playset_books", "playset_book_sections"]) {
      assert.match(
        sql,
        new RegExp(
          `GRANT SELECT, INSERT, UPDATE, DELETE ON public\\.${table} TO authenticated`,
          "i"
        ),
        `${table} has no authenticated grant for its policies`
      );
      assert.match(
        sql,
        new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`, "i"),
        `${table} has no row rules switched on`
      );
    }
    assert.ok(!/\bTO\s+anon\b/i.test(sql), "signed-out callers are granted access");
  });

  it("never lets a book move adventures or a section move books by a direct update", () => {
    const sql = text();
    assert.match(
      sql,
      /BEFORE UPDATE OF playset_id ON public\.playset_books/i,
      "a book can move playsets"
    );
    assert.match(
      sql,
      /BEFORE UPDATE OF book_id ON public\.playset_book_sections/i,
      "a section can move books"
    );
    assert.ok(
      (sql.match(/RAISE EXCEPTION 'a (?:book|section) cannot move[^']*' USING ERRCODE = '23514'/gi) ?? []).length === 2,
      "both immutability guards do not refuse with 23514"
    );
  });

  it("searches as the caller (SECURITY INVOKER) with an empty search path, English web-search syntax and [[ ]] snippet markers", () => {
    const sql = text();
    const section = functionSection(sql, "public.search_adventure_books");
    assert.match(
      section,
      /\(\s*p_playset_id text,\s*p_query text,\s*p_limit int/i,
      "the search does not take (playset id, query, limit)"
    );
    assert.match(
      section,
      /RETURNS TABLE \(\s*book_key text,\s*section_key text,\s*heading text,\s*level integer,\s*rank real,\s*snippet text\s*\)/i,
      "the search does not return book key, section key, heading, level, rank and snippet"
    );
    assert.match(
      section,
      /SECURITY INVOKER\s+SET search_path = ''/i,
      "the search is not an invoker with a pinned empty search_path, so the row rules would not decide what it sees"
    );
    assert.ok(
      !/SECURITY DEFINER/i.test(section),
      "the search must not run as definer: the caller's row rules decide"
    );
    assert.match(
      section,
      /\(select auth\.uid\(\)\) IS NULL[\s\S]*?42501/i,
      "signed-out callers are not refused with 42501"
    );
    assert.match(
      section,
      /websearch_to_tsquery\('english',/i,
      "the search does not use web-search syntax in English"
    );
    assert.match(section, /search_vector @@/i, "the search does not match the weighted vector");
    assert.match(
      section,
      /ts_rank\(/i,
      "the search does not rank by the weighted vector"
    );
    assert.match(
      section,
      /ts_headline\('english',\s*s\.heading \|\| ' ' \|\| s\.markdown/i,
      "the snippet is not a headline over the heading and the Markdown together, so a heading-only match would go unmarked"
    );
    assert.match(
      section,
      /btrim\(p_query\)[\s\S]*?23514/i,
      "a blank query is not refused with 23514"
    );
    assert.match(
      section,
      /b\.playset_id = p_playset_id/i,
      "the search does not limit itself to the named adventure's books"
    );
    assert.match(
      section,
      /StartSel=\[\[/i,
      "the snippet does not open matches with [["
    );
    assert.match(
      section,
      /StopSel=\]\]/i,
      "the snippet does not close matches with ]]"
    );
    assert.ok(
      !/StartSel=<|StopSel=<|<b>|<\/b>/i.test(section),
      "the snippet markers must be plain characters, never HTML tags"
    );
    assert.match(
      section,
      /ORDER BY[^;]*rank DESC/i,
      "the search does not rank the best match first"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.search_adventure_books\(text, text, integer\) FROM PUBLIC, anon/i,
      "signed-out callers are not revoked from the search"
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.search_adventure_books\(text, text, integer\) TO authenticated/i,
      "signed-in callers are not granted the search"
    );
  });
});
