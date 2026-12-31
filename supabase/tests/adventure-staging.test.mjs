import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Adventure document staging (#823, spec #708): one creator-only
// staging table (one row per part, cascading from the adventure),
// three SECURITY INVOKER functions — begin (deleting the adventure's
// day-old stagings), discard and assemble — each checking the caller
// from auth.uid(), granted to signed-in users only. The live test
// proves the staging round-trip; this test pins the table rules and
// the functions' invoker settings.
const stagingFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_adventure_staging.sql")
  );
  assert.equal(files.length, 1, "expected one *_adventure_staging.sql");
  return files[0];
};

const text = () => readFileSync(join(dir, stagingFile()), "utf8");

const functionSection = (sql, qualifiedName) => {
  const plain = sql.indexOf(`CREATE FUNCTION ${qualifiedName}`);
  const replaced = sql.indexOf(`CREATE OR REPLACE FUNCTION ${qualifiedName}`);
  const start = plain >= 0 ? plain : replaced;
  assert.ok(start >= 0, `${qualifiedName} is not defined`);
  const marker =
    plain >= 0
      ? `CREATE FUNCTION ${qualifiedName}`
      : `CREATE OR REPLACE FUNCTION ${qualifiedName}`;
  const rest = sql.slice(start + marker.length);
  const next = rest.search(/CREATE (?:OR REPLACE )?FUNCTION (?:public|private)\./);
  return next >= 0 ? rest.slice(0, next) : rest;
};

describe("adventure staging migration (#823)", () => {
  it("is named 20270301160000_adventure_staging.sql and sorts after the migrations it waits on", () => {
    assert.equal(stagingFile(), "20270301160000_adventure_staging.sql");
    const stamp = stagingFile().slice(0, 14);
    for (const predecessor of [
      // Spec 1 (#707) and GM assistant v2 (#251) migrations, and the
      // waited-on tickets' migrations (#807's reader needs none;
      // #797's book splitter is a shared module).
      "20270301110000_mark_threat_menace.sql",
      "20270301060000_picture_records.sql",
      "20261230000000_playset_locations.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${stagingFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("stages one part per row, cascading from the adventure", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE TABLE IF NOT EXISTS public\.playset_stagings \(\s*staging_id uuid NOT NULL,\s*playset_id text NOT NULL REFERENCES public\.playsets \(id\) ON DELETE CASCADE,\s*part_number integer NOT NULL CHECK \(part_number >= 0\),\s*kind text NOT NULL CHECK \(kind IN \('header', 'book-section', 'items'\)\),\s*content jsonb NOT NULL,\s*created_at timestamptz NOT NULL DEFAULT now\(\),\s*PRIMARY KEY \(staging_id, part_number\)/i,
      "the staging table does not hold one numbered part per row, cascading from the adventure"
    );
  });

  it("is creator-only under row rules, signed-in only", () => {
    const sql = text();
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);
    for (const operation of ["select", "insert", "delete"]) {
      assert.match(
        sql,
        new RegExp(
          `CREATE POLICY "playset_stagings_${operation}_creator"[\\s\\S]*?private\\.is_playset_creator\\(playset_id\\)`,
          "i"
        ),
        `the ${operation} rule is not the adventure creator's alone`
      );
    }
    assert.match(
      sql,
      /GRANT SELECT, INSERT, DELETE ON public\.playset_stagings TO authenticated/i
    );
    assert.ok(
      !/GRANT[^;]*playset_stagings[^;]*\b(anon|PUBLIC)\b/i.test(sql),
      "the staging table is granted to anon or PUBLIC"
    );
  });

  it("begin_adventure_staging is invoker, checks the creator from auth.uid(), deletes day-old stagings", () => {
    const sql = text();
    const section = functionSection(sql, "public.begin_adventure_staging");
    assert.match(
      section,
      /^\(\s*p_playset_id text\s*\)\s*RETURNS uuid\s*LANGUAGE plpgsql\s*SECURITY INVOKER\s*SET search_path = ''/i,
      "begin_adventure_staging is not SECURITY INVOKER with an empty search path"
    );
    assert.match(section, /auth\.uid\(\)/i);
    assert.ok(
      /p\.creator = v_uid[\s\S]*?ERRCODE = '42501'/i.test(section),
      "begin_adventure_staging does not refuse a non-creator with 42501"
    );
    assert.ok(
      !/private\./i.test(section.replace(/^\s*--.*$/gm, "")),
      "begin_adventure_staging must not reach into the private schema as the caller"
    );
    assert.ok(
      /created_at < now\(\) - interval '1 day'/i.test(section),
      "begin_adventure_staging does not delete stagings older than a day"
    );
    assert.ok(
      !/SECURITY DEFINER/i.test(section),
      "begin_adventure_staging must run with the caller's own access"
    );
  });

  it("discard_adventure_staging is invoker and deletes one staging in one call", () => {
    const section = functionSection(text(), "public.discard_adventure_staging");
    assert.match(
      section,
      /^\(\s*p_staging_id uuid\s*\)\s*RETURNS void\s*LANGUAGE plpgsql\s*SECURITY INVOKER\s*SET search_path = ''/i,
      "discard_adventure_staging is not SECURITY INVOKER with an empty search path"
    );
    assert.match(section, /auth\.uid\(\)/i);
    assert.ok(
      /DELETE FROM public\.playset_stagings\s+WHERE staging_id = p_staging_id/i.test(
        section
      ),
      "discard_adventure_staging does not delete the one staging"
    );
    assert.ok(
      !/SECURITY DEFINER/i.test(section),
      "discard_adventure_staging must run with the caller's own access"
    );
  });

  it("staged_document is invoker, checks the caller and joins split sections in part order", () => {
    const section = functionSection(text(), "public.staged_document");
    assert.match(
      section,
      /^\(\s*p_staging_id uuid\s*\)\s*RETURNS jsonb\s*LANGUAGE plpgsql\s*STABLE\s*SECURITY INVOKER\s*SET search_path = ''/i,
      "staged_document is not SECURITY INVOKER with an empty search path"
    );
    assert.match(section, /auth\.uid\(\)/i);
    assert.ok(
      /v_uid IS NULL[\s\S]*?ERRCODE = '42501'/i.test(section),
      "staged_document does not refuse a signed-out caller with 42501"
    );
    assert.ok(
      /string_agg\(part\.content ->> 'chunk', '' ORDER BY part\.part_number\)/i.test(
        section
      ),
      "staged_document does not join a split section's chunks in part order"
    );
    assert.ok(
      !/SECURITY DEFINER/i.test(section),
      "staged_document must run with the caller's own access"
    );
  });

  it("refuses a bad shape with 23514 and grants all three functions to signed-in users only", () => {
    const sql = text();
    for (const name of [
      "begin_adventure_staging",
      "discard_adventure_staging",
      "staged_document",
    ]) {
      const section = functionSection(sql, `public.${name}`);
      assert.match(
        section,
        /ERRCODE = '23514'/i,
        `${name} does not refuse a bad shape with 23514`
      );
    }
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.begin_adventure_staging\(text\) FROM PUBLIC, anon;\s*GRANT EXECUTE ON FUNCTION public\.begin_adventure_staging\(text\) TO authenticated/i
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.discard_adventure_staging\(uuid\) FROM PUBLIC, anon;\s*GRANT EXECUTE ON FUNCTION public\.discard_adventure_staging\(uuid\) TO authenticated/i
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.staged_document\(uuid\) FROM PUBLIC, anon;\s*GRANT EXECUTE ON FUNCTION public\.staged_document\(uuid\) TO authenticated/i
    );
  });
});
