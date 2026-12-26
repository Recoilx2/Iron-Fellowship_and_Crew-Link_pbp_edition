import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Playset content filter (ticket #375, spec #250): one jsonb column on
// playsets holding the filter the creator picks (a preset id and rule
// lines, empty by default), copied onto a campaign when play starts
// from the playset (#488). It takes the playset row's rules: every
// signed-in user reads it, only its creator writes it.
const filterFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_content_filter.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_content_filter.sql migration (#375)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, filterFile()), "utf8");

describe("playset content filter migration (#375)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(filterFile(), /^\d{14}_playset_content_filter\.sql$/);
  });

  it("sorts after the builder playset target migration", () => {
    const stamp = filterFile().slice(0, 14);
    assert.ok(
      stamp > "20270112000000",
      `${filterFile()} would run before an already-applied migration`
    );
  });

  it("adds content_filter as an object column on playsets, empty by default", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.playsets[\s\S]*?ADD COLUMN IF NOT EXISTS\s+content_filter\s+jsonb\s+NOT NULL\s+DEFAULT\s+'\{\}'::jsonb/i,
      "playsets gains no empty-by-default content_filter object column"
    );
  });

  it("keeps the playset row's read and write rules instead of restating policies", () => {
    const sql = text();
    assert.ok(
      !/CREATE POLICY|DROP POLICY/i.test(sql),
      "content_filter must inherit the playsets policies, not restate them"
    );
    const playsets = readFileSync(
      join(dir, "20261225000000_playsets.sql"),
      "utf8"
    );
    assert.match(
      playsets,
      /playsets_select_signed_in[\s\S]*?authenticated[\s\S]*?USING \(true\)/i,
      "signed-in users cannot read playset rows (content_filter included)"
    );
    assert.match(
      playsets,
      /playsets_update_creator[\s\S]*?creator = \(select auth\.uid\(\)\)/i,
      "non-creators can write playset rows (content_filter included)"
    );
  });
});
