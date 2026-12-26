import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Playset lore (#365, spec #250): a playset holds lore mirroring the
// world lore (name, image filenames, icon, sharing flag, tags), plus
// the public and GM-only notes each entry carries in playset_notes.
// Everything is creator-only (decision #358).
const loreFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_lore.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_lore.sql migration (#365)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, loreFile()), "utf8");

describe("playset lore migration (#365)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(loreFile(), /^\d{14}_playset_lore\.sql$/);
  });

  it("sorts after the playset NPCs migration", () => {
    const stamp = loreFile().slice(0, 14);
    assert.ok(
      stamp > "20270101000000",
      `${loreFile()} would run before an already-applied migration`
    );
  });

  it("creates playset lore with the world lore columns", () => {
    const sql = text();
    assert.match(sql, /CREATE TABLE IF NOT EXISTS\s+public\.playset_lore/i);
    assert.match(sql, /playset_id\s+text\s+NOT NULL\s+REFERENCES\s+public\.playsets\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i);
    for (const column of [
      "name",
      "image_filenames",
      "icon",
      "shared_with_players",
      "tags",
    ]) {
      assert.match(
        sql,
        new RegExp(`\\b${column}\\b`),
        `playset_lore is missing ${column}`
      );
    }
  });

  it("refuses moving a lore entry to another playset", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE TRIGGER\s+playset_lore_playset_immutable/i,
      "no guard refuses moving a lore entry to another playset"
    );
  });

  it("widens the one-parent check to location, NPC or lore", () => {
    const sql = text();
    assert.match(
      sql,
      /ADD CONSTRAINT\s+playset_notes_one_parent\s+CHECK\s*\(\s*num_nonnulls\(\s*location_id\s*,\s*npc_id\s*,\s*lore_id\s*\)\s*=\s*1\s*\)/i,
      "no one-parent check widened to location-or-NPC-or-lore is added"
    );
  });

  it("adds the lore note link with one public and one GM-only note", () => {
    const sql = text();
    assert.match(sql, /ALTER TABLE\s+public\.playset_notes/i);
    assert.match(sql, /lore_id\s+uuid\b[^;]*REFERENCES\s+public\.playset_lore\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i);
    assert.match(sql, /CREATE UNIQUE INDEX[\s\S]{0,300}playset_notes_unique_lore/i);
    assert.match(
      sql,
      /reject_playset_note_other_playset[\s\S]{0,1200}entry\.playset_id\s*=\s*NEW\.playset_id/,
      "the note guard does not check the lore entry's playset"
    );
  });

  it("makes the new table creator-only and grants nothing to anon", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.playset_lore\s+ENABLE ROW LEVEL SECURITY/i,
      "playset_lore has no row-level security"
    );
    assert.match(
      sql,
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.playset_lore TO authenticated/i,
      "playset_lore is not granted to signed-in callers"
    );
    assert.match(
      sql,
      /is_playset_creator/,
      "policies do not gate on the playset's creator"
    );
    assert.ok(!/\bTO\s+anon\b/i.test(sql), "signed-out callers are granted access");
  });
});
