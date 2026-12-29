import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Playset suggested ruleset (ticket #742, spec #707): one nullable
// column on playsets naming the ruleset a new campaign from the
// adventure starts on by default. It references the rulesets table
// and clears when that ruleset is deleted, so a deleted suggestion
// reads as none instead of blocking the delete. It takes the
// playset row's rules: every signed-in user reads it, only its
// creator writes it.
const suggestedFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_suggested_ruleset.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_suggested_ruleset.sql migration (#742)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, suggestedFile()), "utf8");

describe("playset suggested ruleset migration (#742)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(suggestedFile(), /^\d{14}_playset_suggested_ruleset\.sql$/);
  });

  it("sorts after the playset proposal-apply map-image migration", () => {
    const stamp = suggestedFile().slice(0, 14);
    assert.ok(
      stamp > "20270119000000",
      `${suggestedFile()} would run before an already-applied migration`
    );
  });

  it("adds suggested_ruleset_id as a nullable text column on playsets", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.playsets[\s\S]*?ADD COLUMN IF NOT EXISTS\s+suggested_ruleset_id\s+text(?!\s+NOT\s+NULL)/i,
      "playsets gains no nullable suggested_ruleset_id text column"
    );
  });

  it("references the rulesets table and clears on delete", () => {
    const sql = text();
    assert.match(
      sql,
      /suggested_ruleset_id\s+text\s+REFERENCES\s+public\.rulesets\s*\(\s*id\s*\)\s+ON DELETE SET NULL/i,
      "suggested_ruleset_id must reference rulesets(id) ON DELETE SET NULL"
    );
  });

  it("keeps the playset row's read and write rules instead of restating policies", () => {
    const sql = text();
    assert.ok(
      !/CREATE POLICY|DROP POLICY/i.test(sql),
      "suggested_ruleset_id must inherit the playsets policies, not restate them"
    );
    const playsets = readFileSync(
      join(dir, "20261225000000_playsets.sql"),
      "utf8"
    );
    assert.match(
      playsets,
      /playsets_select_signed_in[\s\S]*?authenticated[\s\S]*?USING \(true\)/i,
      "signed-in users cannot read playset rows (suggested_ruleset_id included)"
    );
    assert.match(
      playsets,
      /playsets_update_creator[\s\S]*?creator = \(select auth\.uid\(\)\)/i,
      "non-creators can write playset rows (suggested_ruleset_id included)"
    );
  });
});
