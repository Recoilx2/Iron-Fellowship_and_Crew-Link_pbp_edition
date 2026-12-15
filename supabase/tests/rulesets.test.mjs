import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

const rulesetsFile = () => {
  const files = readdirSync(dir).filter((f) => f.endsWith("_rulesets.sql"));
  assert.equal(
    files.length,
    1,
    "expected one *_rulesets.sql migration (#283)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, rulesetsFile()), "utf8");

describe("rulesets migration (#283)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(rulesetsFile(), /^\d{14}_rulesets\.sql$/);
  });

  it("sorts after the latest applied migration chain", () => {
    const stamp = rulesetsFile().slice(0, 14);
    assert.ok(
      stamp > "20261207120000",
      `${rulesetsFile()} would run before an already-applied migration`
    );
  });

  it("creates public.rulesets with the catalogue columns from #272", () => {
    const sql = text();
    assert.match(sql, /CREATE TABLE IF NOT EXISTS\s+public\.rulesets/i);
    assert.match(sql, /id\s+text\s+PRIMARY KEY\s+DEFAULT\s+gen_random_uuid\(\)::text/i);
    assert.match(sql, /name\s+text\s+NOT NULL/i);
    assert.match(
      sql,
      /creator\s+uuid\s+REFERENCES\s+auth\.users\s*\(\s*id\s*\)\s+ON DELETE SET NULL/i,
      "creator is not cleared (rows kept) when its user is deleted"
    );
    assert.match(sql, /source\s+text\s+NOT NULL/i);
    assert.match(
      sql,
      /CHECK\s*\(\s*source\s+IN\s*\(\s*'builtin'\s*,\s*'mounted'\s*,\s*'user'\s*\)\s*\)/i
    );
    assert.match(sql, /content\s+jsonb/i);
    assert.match(sql, /settings\s+jsonb/i);
    assert.match(sql, /copied_from\s+text/i);
    assert.match(sql, /created_at\s+timestamptz/i);
    assert.match(sql, /updated_at\s+timestamptz/i);
  });

  it("inserts the built-in classic and starforged rows", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO\s+public\.rulesets[\s\S]*?'classic'\s*,\s*'Ironsworn'\s*,\s*NULL\s*,\s*'builtin'/i,
      "no classic/Ironsworn built-in row"
    );
    assert.match(
      sql,
      /INSERT INTO\s+public\.rulesets[\s\S]*?'starforged'\s*,\s*'Starforged'\s*,\s*NULL\s*,\s*'builtin'/i,
      "no starforged built-in row"
    );
  });

  it("enables row-level security and lets every signed-in user read", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.rulesets\s+ENABLE ROW LEVEL SECURITY/i
    );
    assert.match(
      sql,
      /FOR SELECT\s+TO\s+authenticated\s+USING\s*\(\s*true\s*\)/i,
      "SELECT is not open to every signed-in user"
    );
    assert.ok(!/\bTO\s+anon\b/i.test(sql), "signed-out readers are granted access");
  });

  it("lets a signed-in user insert only their own user row", () => {
    const sql = text();
    assert.match(
      sql,
      /FOR INSERT\s+TO\s+authenticated\s+WITH CHECK\s*\([\s\S]*?source\s*=\s*'user'[\s\S]*?creator\s*=\s*\(select\s+auth\.uid\(\)\)/i,
      "INSERT does not require a user row created by the caller"
    );
  });

  it("lets only the creator update or delete a user row, source and creator unchanged", () => {
    const sql = text();
    assert.match(
      sql,
      /FOR UPDATE\s+TO\s+authenticated\s+USING\s*\([\s\S]*?source\s*=\s*'user'[\s\S]*?creator\s*=\s*\(select\s+auth\.uid\(\)\)\s*\)\s*WITH CHECK\s*\([\s\S]*?source\s*=\s*'user'[\s\S]*?creator\s*=\s*\(select\s+auth\.uid\(\)\)/i,
      "UPDATE does not keep source='user' and creator as the caller"
    );
    assert.match(
      sql,
      /FOR DELETE\s+TO\s+authenticated\s+USING\s*\([\s\S]*?source\s*=\s*'user'[\s\S]*?creator\s*=\s*\(select\s+auth\.uid\(\)\)/i,
      "DELETE is not limited to the creator's user rows"
    );
  });
});
