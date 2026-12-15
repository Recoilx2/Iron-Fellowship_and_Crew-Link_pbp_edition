import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

const rulesetFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_character_ruleset.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_character_ruleset.sql migration (#285)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, rulesetFile()), "utf8");

describe("character ruleset migration (#285)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(rulesetFile(), /^\d{14}_character_ruleset\.sql$/);
  });

  it("sorts after the campaign ruleset migration whose campaigns it reads", () => {
    const stamp = rulesetFile().slice(0, 14);
    assert.ok(
      stamp > "20261208130000",
      `${rulesetFile()} runs before campaigns.ruleset_id exists`
    );
  });

  it("adds characters.ruleset_id defaulting to classic, referencing the catalogue", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.characters[\s\S]*?ADD COLUMN IF NOT EXISTS\s+ruleset_id\s+text\s+NOT NULL\s+DEFAULT\s+'classic'[\s\S]*?REFERENCES\s+public\.rulesets\s*\(\s*id\s*\)\s+ON DELETE RESTRICT/i,
      "characters.ruleset_id is not NOT NULL DEFAULT 'classic' referencing rulesets"
    );
  });

  it("refuses a character whose ruleset differs from its campaign's, on insert and on campaign or ruleset updates", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION\s+public\.character_ruleset_matches_campaign\(\)/i,
      "no guard function checks the character's ruleset against its campaign"
    );
    assert.match(
      sql,
      /SELECT\s+ruleset_id[\s\S]*?FROM\s+public\.campaigns/i,
      "the guard does not read the campaign's ruleset"
    );
    assert.match(
      sql,
      /RAISE EXCEPTION[^;]*ruleset[^;]*does not match[^;]*campaign/i,
      "the guard does not refuse a mismatched ruleset with a message"
    );
    assert.match(
      sql,
      /CREATE TRIGGER\s+characters_ruleset_matches_campaign\s+BEFORE INSERT OR UPDATE OF\s+campaign_id\s*,\s*ruleset_id\s+ON\s+public\.characters/i,
      "the guard trigger is not BEFORE INSERT OR UPDATE OF campaign_id, ruleset_id on characters"
    );
  });
});
