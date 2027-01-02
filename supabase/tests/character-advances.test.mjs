import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Character advances (spec #1389, task 5). The live test proves the
// behaviour; this test pins the migration's shape: the completed flag on
// assets (covered by the assets table's existing policies), the advances
// table that nobody writes directly, and the two database functions that
// check the caller from auth.uid() and are granted to signed-in callers only.
const file = () => {
  const files = readdirSync(dir).filter((f) => f.endsWith("_character_advances.sql"));
  assert.equal(files.length, 1, "expected one *_character_advances.sql migration (#1389)");
  return files[0];
};
const text = () => readFileSync(join(dir, file()), "utf8");

const functionSection = (sql, name) => {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION ${name}`);
  assert.ok(start >= 0, `${name} is defined`);
  const next = sql.indexOf("CREATE OR REPLACE FUNCTION", start + 1);
  return sql.slice(start, next < 0 ? undefined : next);
};

describe("character advances migration (#1389)", () => {
  it("follows the <UTC timestamp>_character_advances.sql convention", () => {
    assert.match(file(), /^\d{14}_character_advances\.sql$/);
  });

  it("adds a completed flag to assets that old rows read as false", () => {
    assert.match(
      text(),
      /ALTER TABLE public\.character_assets\s+ADD COLUMN IF NOT EXISTS completed boolean NOT NULL DEFAULT false/
    );
  });

  it("keeps advances readable as the character is and writable by no one directly", () => {
    const sql = text();
    assert.match(sql, /ALTER TABLE public\.character_advances ENABLE ROW LEVEL SECURITY/);
    assert.match(sql, /FOR SELECT TO authenticated USING \(\s*private\.is_character_visible\(character_id\)/);
    assert.match(sql, /GRANT SELECT ON public\.character_advances TO authenticated/);
    assert.doesNotMatch(sql, /GRANT[^;]*(INSERT|UPDATE|DELETE)[^;]*character_advances/);
    assert.doesNotMatch(sql, /CREATE POLICY[^;]*FOR (INSERT|UPDATE|DELETE)/);
  });

  it("runs the advance as the owner only, as the database owner with a pinned search path", () => {
    const section = functionSection(text(), "public.advance_character");
    assert.match(section, /SECURITY DEFINER/);
    assert.match(section, /SET search_path = ''/);
    assert.match(section, /\(select auth\.uid\(\)\)/);
    assert.match(section, /v_owner IS DISTINCT FROM caller/);
    assert.match(section, /'spent'|\{spent\}/);
  });

  it("lets a campaign's GM undo, or the owner of a lone character its latest advance", () => {
    const section = functionSection(text(), "public.undo_character_advance");
    assert.match(section, /SECURITY DEFINER/);
    assert.match(section, /SET search_path = ''/);
    assert.match(section, /private\.is_campaign_gm\(v_campaign\)/);
    assert.match(section, /v_owner IS DISTINCT FROM caller/);
    assert.match(section, /only the latest advance can be undone/);
  });

  it("grants both functions to signed-in callers only", () => {
    const sql = text();
    for (const signature of [
      "public.advance_character(uuid, text, text, uuid[], integer, jsonb, integer)",
      "public.undo_character_advance(uuid)",
    ]) {
      assert.ok(
        sql.includes(`REVOKE EXECUTE ON FUNCTION ${signature} FROM PUBLIC, anon;`),
        `${signature} is revoked from public and anon`
      );
      assert.ok(
        sql.includes(`GRANT EXECUTE ON FUNCTION ${signature} TO authenticated;`),
        `${signature} is granted to authenticated`
      );
    }
  });
});
