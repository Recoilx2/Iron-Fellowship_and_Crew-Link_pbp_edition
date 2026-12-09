import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

const idsFile = () => {
  const files = readdirSync(dir).filter((f) => f.endsWith("_ruleset_ids.sql"));
  assert.equal(files.length, 1, "expected one *_ruleset_ids.sql migration (#455)");
  return files[0];
};

const text = () => readFileSync(join(dir, idsFile()), "utf8");

describe("ruleset ids migration (#455, decision #299)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the rulesets table", () => {
    assert.match(idsFile(), /^\d{14}_ruleset_ids\.sql$/);
    const stamp = idsFile().slice(0, 14);
    assert.ok(
      stamp > "20261208120000",
      `${idsFile()} would run before the rulesets table exists`
    );
  });

  it("marks the database-generated id with a sentinel default the guard replaces", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.rulesets\s+ALTER COLUMN\s+id\s+SET DEFAULT\s+'__generated_by_database__'/i,
      "an omitted id is not marked for the guard to generate"
    );
    assert.match(sql, /gen_random_uuid\(\)::text/i, "the guard generates no uuid");
  });

  it("refuses a user-row insert naming an explicit id", () => {
    const sql = text();
    assert.match(
      sql,
      /NEW\.source\s*=\s*'user'[\s\S]*?NEW\.id IS DISTINCT FROM\s+'__generated_by_database__'[\s\S]*?RAISE EXCEPTION/i,
      "a browser-chosen user ruleset id is not refused"
    );
  });

  it("refuses changing a ruleset id on update", () => {
    const sql = text();
    assert.match(
      sql,
      /NEW\.id IS DISTINCT FROM\s+OLD\.id[\s\S]*?RAISE EXCEPTION/i,
      "a ruleset id change is not refused"
    );
    assert.match(
      sql,
      /BEFORE INSERT OR UPDATE ON public\.rulesets[\s\S]*?guard_ruleset_id/i,
      "the guard is not wired before insert/update"
    );
  });
});
