import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Playset random tables (#366, spec #250): named tables with a sharing
// flag, a die size (unset means a d100, checked in the API modules)
// and their rows as a JSON array on the table's row. Everything is
// creator-only (decision #358); the database does not check ranges.
const tablesFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_random_tables.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_random_tables.sql migration (#366)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, tablesFile()), "utf8");

describe("playset random tables migration (#366)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(tablesFile(), /^\d{14}_playset_random_tables\.sql$/);
  });

  it("sorts after the playset lore migration", () => {
    const stamp = tablesFile().slice(0, 14);
    assert.ok(
      stamp > "20270102000000",
      `${tablesFile()} would run before an already-applied migration`
    );
  });

  it("creates playset random tables with name, sharing flag, die size and JSON rows", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE TABLE IF NOT EXISTS\s+public\.playset_random_tables/i
    );
    assert.match(
      sql,
      /playset_id\s+text\s+NOT NULL\s+REFERENCES\s+public\.playsets\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i
    );
    for (const column of ["name", "shared_with_players", "die_size", "rows"]) {
      assert.match(
        sql,
        new RegExp(`\\b${column}\\b`),
        `playset_random_tables is missing ${column}`
      );
    }
    assert.match(sql, /\brows\s+jsonb\b/i, "rows are not stored as JSON");
  });

  it("refuses moving a random table to another playset", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE TRIGGER\s+playset_random_tables_playset_immutable/i,
      "no guard refuses moving a random table to another playset"
    );
  });

  it("makes the new table creator-only and grants nothing to anon", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.playset_random_tables\s+ENABLE ROW LEVEL SECURITY/i,
      "playset_random_tables has no row-level security"
    );
    assert.match(
      sql,
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.playset_random_tables TO authenticated/i,
      "playset_random_tables is not granted to signed-in callers"
    );
    assert.match(
      sql,
      /is_playset_creator/,
      "policies do not gate on the playset's creator"
    );
    assert.ok(!/\bTO\s+anon\b/i.test(sql), "signed-out callers are granted access");
  });
});
