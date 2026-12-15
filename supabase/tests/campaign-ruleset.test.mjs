import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

const rulesetFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_campaign_ruleset.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_campaign_ruleset.sql migration (#284)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, rulesetFile()), "utf8");

describe("campaign ruleset migration (#284)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(rulesetFile(), /^\d{14}_campaign_ruleset\.sql$/);
  });

  it("sorts after the rulesets catalogue migration it references", () => {
    const stamp = rulesetFile().slice(0, 14);
    assert.ok(
      stamp > "20261208120000",
      `${rulesetFile()} runs before public.rulesets exists`
    );
  });

  it("adds campaigns.ruleset_id defaulting to classic, referencing the catalogue", () => {
    const sql = text();
    assert.match(
      sql,
      /ADD COLUMN IF NOT EXISTS\s+ruleset_id\s+text\s+NOT NULL\s+DEFAULT\s+'classic'[\s\S]*?REFERENCES\s+public\.rulesets\s*\(\s*id\s*\)\s+ON DELETE RESTRICT/i,
      "campaigns.ruleset_id is not NOT NULL DEFAULT 'classic' referencing rulesets"
    );
  });

  it("replaces the two-argument create_campaign with a ruleset parameter defaulting to classic", () => {
    const sql = text();
    assert.match(
      sql,
      /DROP FUNCTION IF EXISTS\s+public\.create_campaign\s*\(\s*text\s*,\s*text\s*\)/i,
      "the two-argument create_campaign is not dropped"
    );
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION\s+public\.create_campaign\s*\(\s*cname\s+text\s*,\s*ctype\s+text\s*,\s*cruleset\s+text\s+DEFAULT\s+'classic'\s*\)/i,
      "create_campaign has no ruleset parameter defaulting to classic"
    );
    assert.match(
      sql,
      /INSERT INTO\s+public\.campaigns\s*\([^)]*ruleset_id[^)]*\)/i,
      "create_campaign does not store the ruleset on the campaign row"
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION\s+public\.create_campaign\s*\(\s*text\s*,\s*text\s*,\s*text\s*\)\s+TO\s+authenticated/i,
      "the new create_campaign is not granted to signed-in users"
    );
  });

  it("refuses any change to a campaign's ruleset_id", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION\s+public\.keep_campaign_ruleset\(\)/i,
      "no guard function keeps a campaign's ruleset"
    );
    assert.match(
      sql,
      /IF\s+NEW\.ruleset_id\s+IS DISTINCT FROM\s+OLD\.ruleset_id\s+THEN[\s\S]*?RAISE EXCEPTION/i,
      "the guard does not refuse a ruleset_id change"
    );
    assert.match(
      sql,
      /CREATE TRIGGER\s+campaigns_keep_ruleset\s+BEFORE UPDATE ON\s+public\.campaigns/i,
      "the guard trigger is not BEFORE UPDATE on campaigns"
    );
  });
});
