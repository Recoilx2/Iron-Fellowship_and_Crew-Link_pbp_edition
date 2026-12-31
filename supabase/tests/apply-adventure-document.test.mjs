import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The one transactional apply (#824, spec #708): apply_adventure_document
// reads the staged document with the caller's own access, overwrites
// the header fields present, then runs one private step per kind
// from the ordered step list (lore, then random tables), deleting
// the staging as it commits. This static test pins the invoker
// settings, the step list's order and grants; the live test proves
// the apply itself.
const applyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_apply_adventure_document.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_apply_adventure_document.sql"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, applyFile()), "utf8");

const functionSection = (sql, qualifiedName) => {
  const plain = sql.indexOf(`CREATE FUNCTION ${qualifiedName}`);
  const replaced = sql.indexOf(
    `CREATE OR REPLACE FUNCTION ${qualifiedName}`
  );
  const start = plain >= 0 ? plain : replaced;
  assert.ok(start >= 0, `${qualifiedName} is not defined`);
  const marker =
    plain >= 0
      ? `CREATE FUNCTION ${qualifiedName}`
      : `CREATE OR REPLACE FUNCTION ${qualifiedName}`;
  const rest = sql.slice(start + marker.length);
  const next = rest.search(
    /CREATE (?:OR REPLACE )?FUNCTION (?:public|private)\./
  );
  return next >= 0 ? rest.slice(0, next) : rest;
};

describe("apply adventure document migration (#824)", () => {
  it("is named 20270301170000_apply_adventure_document.sql and sorts after the migrations it waits on", () => {
    assert.equal(applyFile(), "20270301170000_apply_adventure_document.sql");
    const stamp = applyFile().slice(0, 14);
    for (const predecessor of [
      // Staging (#823) whose document the apply reads, the picture
      // records (#813) its lore picture references name, and the
      // lore and random-table tables themselves.
      "20270301160000_adventure_staging.sql",
      "20270301060000_picture_records.sql",
      "20270102000000_playset_lore.sql",
      "20270103000000_playset_random_tables.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${applyFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("lists the lore and tables steps at their copy-step positions, in order", () => {
    const sql = text();
    const rows =
      /INSERT INTO private\.adventure_apply_steps \(position, kind, function_name\) VALUES([\s\S]*?);/i.exec(
        sql
      );
    assert.ok(rows, "the apply step list is not seeded");
    const entries = [
      ...rows[1].matchAll(
        /\(\s*(\d+)\s*,\s*'([a-z_]+)'\s*,\s*'([a-z_]+)'\s*\)/gi
      ),
    ].map((m) => ({
      position: Number(m[1]),
      kind: m[2],
      fn: m[3],
    }));
    assert.deepEqual(entries, [
      { position: 40, kind: "lore", fn: "apply_document_lore" },
      { position: 50, kind: "tables", fn: "apply_document_tables" },
    ]);
    assert.match(
      sql,
      /CREATE TABLE IF NOT EXISTS private\.adventure_apply_steps \(\s*position integer PRIMARY KEY,\s*kind text NOT NULL UNIQUE,\s*function_name text NOT NULL UNIQUE\s*\)/i,
      "the apply step list does not hold one numbered kind per row"
    );
  });

  it("apply_adventure_document is invoker, checks the creator from auth.uid(), and refuses bad shapes with 23514", () => {
    const section = functionSection(
      text(),
      "public.apply_adventure_document"
    );
    assert.match(
      section,
      /^\(\s*p_playset_id text,\s*p_staging_id uuid\s*\)\s*RETURNS jsonb\s*LANGUAGE plpgsql\s*SECURITY INVOKER\s*SET search_path = ''/i,
      "apply_adventure_document is not SECURITY INVOKER with an empty search path"
    );
    assert.match(section, /auth\.uid\(\)/i);
    assert.ok(
      /p\.creator = v_uid[\s\S]*?ERRCODE = '42501'/i.test(section),
      "apply_adventure_document does not refuse a non-creator with 42501"
    );
    assert.match(section, /ERRCODE = '23514'/i);
    assert.ok(
      !/SECURITY DEFINER/i.test(section),
      "the apply must run with the caller's own access"
    );
  });

  it("overwrites only the header fields present and deletes the staging on success", () => {
    const section = functionSection(
      text(),
      "public.apply_adventure_document"
    );
    for (const field of [
      "name",
      "description",
      "introduction",
      "suggested_ruleset_id",
      "content_filter",
      "use_setting_truths",
    ]) {
      assert.ok(
        section.includes(field),
        `the header update does not write ${field}`
      );
    }
    assert.ok(
      /DELETE FROM public\.playset_stagings\s+WHERE staging_id = p_staging_id/i.test(
        section
      ),
      "the apply does not delete its staging as it commits"
    );
    assert.ok(
      /FOR step IN SELECT[\s\S]*?private\.adventure_apply_steps[\s\S]*?ORDER BY s\.position\s+LOOP/i.test(
        section
      ),
      "the apply does not walk the step list in position order"
    );
  });

  it("the lore and tables steps are invoker steps returning the ids map", () => {
    const sql = text();
    for (const [name, list] of [
      ["apply_document_lore", "lore"],
      ["apply_document_tables", "tables"],
    ]) {
      const section = functionSection(sql, `private.${name}`);
      assert.match(
        section,
        /^\(\s*pid text,\s*document jsonb,\s*ids jsonb\s*\)\s*RETURNS jsonb\s*LANGUAGE plpgsql\s*SECURITY INVOKER\s*SET search_path = ''/i,
        `${name} is not an invoker (pid, document, ids) -> jsonb step`
      );
      assert.match(
        section,
        new RegExp(`document -> '${list}'`, "i"),
        `${name} does not read the document's ${list} list`
      );
      assert.ok(
        !/SECURITY DEFINER/i.test(section),
        `${name} must run with the caller's own access`
      );
    }
  });

  it("grants execution to signed-in users only: the apply and its steps, never anon or PUBLIC", () => {
    const sql = text();
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.apply_adventure_document\(text, uuid\) FROM PUBLIC, anon;\s*GRANT EXECUTE ON FUNCTION public\.apply_adventure_document\(text, uuid\) TO authenticated/i
    );
    for (const name of ["apply_document_lore", "apply_document_tables"]) {
      assert.match(
        sql,
        new RegExp(
          `REVOKE EXECUTE ON FUNCTION private\\.${name}\\(text, jsonb, jsonb\\) FROM PUBLIC, anon;\\s*GRANT EXECUTE ON FUNCTION private\\.${name}\\(text, jsonb, jsonb\\) TO authenticated`,
          "i"
        ),
        `${name} is not granted to signed-in users only`
      );
    }
    assert.ok(
      !/GRANT[^;]*\b(anon|PUBLIC)\b[^;]*ON FUNCTION/i.test(sql),
      "a function is granted to anon or PUBLIC"
    );
  });

  it("the step list is readable by the invoker apply as the caller, and writable by nobody through the API", () => {
    const sql = text();
    assert.match(
      sql,
      /GRANT USAGE ON SCHEMA private TO authenticated/i,
      "signed-in callers cannot reach the private steps"
    );
    assert.match(
      sql,
      /GRANT SELECT ON TABLE private\.adventure_apply_steps TO authenticated/i,
      "the invoker apply cannot read its step list as the caller"
    );
    assert.ok(
      !/GRANT[^;]*\b(INSERT|UPDATE|DELETE)\b[^;]*ON TABLE private\.adventure_apply_steps/i.test(
        sql
      ) &&
        !/GRANT[^;]*ON TABLE private\.adventure_apply_steps[^;]*\b(INSERT|UPDATE|DELETE)\b/i.test(
          sql
        ),
      "the step list is writable through a grant"
    );
    assert.ok(
      !/GRANT[^;]*ON TABLE private\.adventure_apply_steps[^;]*TO (?:anon|PUBLIC)/i.test(
        sql
      ),
      "the step list is readable by anon or PUBLIC"
    );
  });
});
