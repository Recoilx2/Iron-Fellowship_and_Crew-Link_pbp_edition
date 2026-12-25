import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

const playsetsFile = () => {
  const files = readdirSync(dir).filter((f) => f.endsWith("_playsets.sql"));
  assert.equal(
    files.length,
    1,
    "expected one *_playsets.sql migration (#389)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, playsetsFile()), "utf8");

describe("playsets migration (#389)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(playsetsFile(), /^\d{14}_playsets\.sql$/);
  });

  it("sorts after the latest applied migration chain", () => {
    const stamp = playsetsFile().slice(0, 14);
    assert.ok(
      stamp > "20261224000000",
      `${playsetsFile()} would run before an already-applied migration`
    );
  });

  it("creates public.playsets with the playset columns", () => {
    const sql = text();
    assert.match(sql, /CREATE TABLE IF NOT EXISTS\s+public\.playsets/i);
    assert.match(sql, /id\s+text\s+PRIMARY KEY\s+DEFAULT\s+gen_random_uuid\(\)::text/i);
    assert.match(sql, /name\s+text\s+NOT NULL/i);
    assert.match(
      sql,
      /creator\s+uuid\s+REFERENCES\s+auth\.users\s*\(\s*id\s*\)\s+ON DELETE SET NULL/i,
      "creator is not cleared (rows kept) when its user is deleted"
    );
    assert.match(sql, /description\s+text/i);
    assert.match(sql, /introduction\s+text/i);
    assert.match(sql, /created_at\s+timestamptz/i);
    assert.match(sql, /updated_at\s+timestamptz/i);
  });

  it("enables row-level security and lets every signed-in user read", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.playsets\s+ENABLE ROW LEVEL SECURITY/i
    );
    assert.match(
      sql,
      /FOR SELECT\s+TO\s+authenticated\s+USING\s*\(\s*true\s*\)/i,
      "SELECT is not open to every signed-in user"
    );
    assert.ok(!/\bTO\s+anon\b/i.test(sql), "signed-out readers are granted access");
  });

  it("lets a signed-in user insert only a playset they created", () => {
    const sql = text();
    assert.match(
      sql,
      /FOR INSERT\s+TO\s+authenticated\s+WITH CHECK\s*\([\s\S]*?creator\s*=\s*\(select\s+auth\.uid\(\)\)/i,
      "INSERT does not require the caller as creator"
    );
  });

  it("lets only the creator update or delete a playset, creator unchanged", () => {
    const sql = text();
    assert.match(
      sql,
      /FOR UPDATE\s+TO\s+authenticated\s+USING\s*\([\s\S]*?creator\s*=\s*\(select\s+auth\.uid\(\)\)\s*\)\s*WITH CHECK\s*\([\s\S]*?creator\s*=\s*\(select\s+auth\.uid\(\)\)/i,
      "UPDATE does not keep the creator as the caller"
    );
    assert.match(
      sql,
      /FOR DELETE\s+TO\s+authenticated\s+USING\s*\([\s\S]*?creator\s*=\s*\(select\s+auth\.uid\(\)\)/i,
      "DELETE is not limited to the creator"
    );
    assert.match(
      sql,
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.playsets TO authenticated/i,
      "signed-in callers are not granted the table"
    );
  });
});
