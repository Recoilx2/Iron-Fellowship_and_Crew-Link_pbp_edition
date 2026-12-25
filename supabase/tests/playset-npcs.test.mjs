import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Playset NPCs (#364, spec #250): a playset holds NPCs mirroring the
// world NPCs (voice included) and their GM details table, plus the
// public and GM-only notes each NPC carries in playset_notes.
// Everything is creator-only (decision #358).
const npcsFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_npcs.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_npcs.sql migration (#364)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, npcsFile()), "utf8");

describe("playset NPCs migration (#364)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(npcsFile(), /^\d{14}_playset_npcs\.sql$/);
  });

  it("sorts after the playset images migration", () => {
    const stamp = npcsFile().slice(0, 14);
    assert.ok(
      stamp > "20261231000000",
      `${npcsFile()} would run before an already-applied migration`
    );
  });

  it("creates playset NPCs with the world NPC columns, voice included", () => {
    const sql = text();
    assert.match(sql, /CREATE TABLE IF NOT EXISTS\s+public\.playset_npcs/i);
    assert.match(sql, /playset_id\s+text\s+NOT NULL\s+REFERENCES\s+public\.playsets\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i);
    for (const column of [
      "image_filenames",
      "icon",
      "shared_with_players",
      "pronouns",
      "species",
      "last_location_id",
      "character_connections",
      "character_bonds",
      "character_bond_progress",
      "rank",
      "callsign",
      "voice",
    ]) {
      assert.match(
        sql,
        new RegExp(`\\b${column}\\b`),
        `playset_npcs is missing ${column}`
      );
    }
  });

  it("keeps an NPC's last location inside its own playset", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE TRIGGER\s+playset_npcs_last_location_same_playset/i,
      "no guard keeps a last location in the same playset"
    );
    assert.match(
      sql,
      /reject_playset_npc_last_location_other_playset[\s\S]{0,600}l\.playset_id\s*=\s*NEW\.playset_id/,
      "the last-location guard does not check the location's playset"
    );
    assert.match(
      sql,
      /CREATE TRIGGER\s+playset_npcs_playset_immutable/i,
      "no guard refuses moving an NPC to another playset"
    );
  });

  it("drops the locations migration's real one-location check by name", () => {
    const sql = text();
    // PostgreSQL auto-names the single-column check
    // playset_notes_location_id_check; dropping a differently named
    // constraint is a no-op and every NPC note then violates it.
    assert.match(
      sql,
      /DROP CONSTRAINT IF EXISTS\s+playset_notes_location_id_check/i,
      "the old location-only check is not dropped under its real name"
    );
    assert.ok(
      !/DROP CONSTRAINT IF EXISTS\s+playset_notes_check\s*;/i.test(sql),
      "the migration still only drops the non-existent playset_notes_check"
    );
    assert.match(
      sql,
      /ADD CONSTRAINT\s+playset_notes_one_parent\s+CHECK\s*\(\s*num_nonnulls\(\s*location_id\s*,\s*npc_id\s*\)\s*=\s*1\s*\)/i,
      "no one-parent check widened to location-or-NPC is added"
    );
    assert.match(
      sql,
      /conrelid\s*=\s*'public\.playset_notes'::regclass/,
      "the re-run guard is not scoped to playset_notes"
    );
  });

  it("creates GM details mirroring the world table and adds the NPC note link", () => {
    const sql = text();
    assert.match(sql, /CREATE TABLE IF NOT EXISTS\s+public\.playset_npc_gm_details/i);
    assert.match(sql, /npc_id\s+uuid\s+PRIMARY KEY\s+REFERENCES\s+public\.playset_npcs\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i);
    for (const column of [
      "goal",
      "role",
      "descriptor",
      "disposition",
      "activity",
      "first_look",
      "revealed_aspect",
    ]) {
      assert.match(
        sql,
        new RegExp(`\\b${column}\\b`),
        `playset_npc_gm_details is missing ${column}`
      );
    }
    assert.match(sql, /ALTER TABLE\s+public\.playset_notes/i);
    assert.match(sql, /npc_id\s+uuid\b[^;]*REFERENCES\s+public\.playset_npcs\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i);
    assert.match(sql, /CREATE UNIQUE INDEX[\s\S]{0,300}playset_notes_unique_npc/i);
  });

  it("makes the new tables creator-only and grants nothing to anon", () => {
    const sql = text();
    for (const table of ["playset_npcs", "playset_npc_gm_details"]) {
      assert.match(
        sql,
        new RegExp(`ALTER TABLE\\s+public\\.${table}\\s+ENABLE ROW LEVEL SECURITY`, "i"),
        `${table} has no row-level security`
      );
      assert.match(
        sql,
        new RegExp(`GRANT SELECT, INSERT, UPDATE, DELETE ON public\\.${table} TO authenticated`, "i"),
        `${table} is not granted to signed-in callers`
      );
    }
    assert.match(
      sql,
      /is_playset_creator/,
      "policies do not gate on the playset's creator"
    );
    assert.ok(!/\bTO\s+anon\b/i.test(sql), "signed-out callers are granted access");
  });
});
