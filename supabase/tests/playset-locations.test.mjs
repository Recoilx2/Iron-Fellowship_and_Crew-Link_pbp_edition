import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Playset locations (#363, spec #250): a playset holds locations with hex
// maps and GM details, mirroring the world tables, plus the playset notes
// (public and GM-only) locations carry. Everything is creator-only
// (decision #358): signed-in users read the playset row, nobody else reads
// its locations, GM details or notes.
const locationsFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_locations.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_locations.sql migration (#363)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, locationsFile()), "utf8");

// The playset-change guard (#684, spec #264) lives in its own later
// migration, mirroring the NPC (#364) and lore (#365) guards.
const immutableFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_location_playset_immutable.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_location_playset_immutable.sql migration (#684)"
  );
  return files[0];
};

const immutableText = () =>
  readFileSync(join(dir, immutableFile()), "utf8");

describe("playset locations migration (#363)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(locationsFile(), /^\d{14}_playset_locations\.sql$/);
  });

  it("sorts after the latest applied migration chain", () => {
    const stamp = locationsFile().slice(0, 14);
    assert.ok(
      stamp > "20261229000000",
      `${locationsFile()} would run before an already-applied migration`
    );
  });

  it("creates playset locations with the world location columns", () => {
    const sql = text();
    assert.match(sql, /CREATE TABLE IF NOT EXISTS\s+public\.playset_locations/i);
    assert.match(sql, /playset_id\s+text\s+NOT NULL\s+REFERENCES\s+public\.playsets\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i);
    assert.match(sql, /parent_location_id\s+uuid\b/i);
    for (const column of [
      "image_filenames",
      "icon",
      "shared_with_players",
      "character_bonds",
      "type",
      "fields",
      "map",
      "map_rows",
      "map_cols",
      "map_hex_size",
      "map_background_image_filename",
      "map_background_image_fit",
      "map_stroke_color",
      "show_map",
    ]) {
      assert.match(
        sql,
        new RegExp(`\\b${column}\\b`),
        `playset_locations is missing ${column}`
      );
    }
  });

  it("keeps a location's parent inside its own playset", () => {
    const sql = text();
    assert.match(sql, /parent_location_id[^;]*REFERENCES\s+public\.playset_locations\s*\(\s*id\s*\)/i);
    assert.match(
      sql,
      /playset_locations_parent_same_playset|parent[\s\S]{0,400}same playset/i,
      "no guard keeps a parent location in the same playset"
    );
  });

  it("creates GM details, notes and note contents mirroring the world tables", () => {
    const sql = text();
    assert.match(sql, /CREATE TABLE IF NOT EXISTS\s+public\.playset_location_gm_details/i);
    assert.match(sql, /location_id\s+uuid\s+PRIMARY KEY\s+REFERENCES\s+public\.playset_locations\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i);
    for (const column of ["fields", "descriptor", "trouble", "location_features"]) {
      assert.match(
        sql,
        new RegExp(`\\b${column}\\b`),
        `playset_location_gm_details is missing ${column}`
      );
    }
    assert.match(sql, /CREATE TABLE IF NOT EXISTS\s+public\.playset_notes/i);
    assert.match(sql, /location_id\s+uuid\b[^;]*REFERENCES\s+public\.playset_locations\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i);
    assert.match(sql, /gm_only\s+boolean/i);
    assert.match(sql, /CREATE UNIQUE INDEX[\s\S]{0,200}playset_notes_unique_location/i);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS\s+public\.playset_note_contents/i);
    assert.match(sql, /note_id\s+uuid\s+PRIMARY KEY\s+REFERENCES\s+public\.playset_notes\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i);
    assert.match(sql, /content\s+text/i);
  });

  it("makes every table creator-only and grants nothing to anon", () => {
    const sql = text();
    for (const table of [
      "playset_locations",
      "playset_location_gm_details",
      "playset_notes",
      "playset_note_contents",
    ]) {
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

describe("playset location playset-change guard (#684)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the locations table", () => {
    assert.match(
      immutableFile(),
      /^\d{14}_playset_location_playset_immutable\.sql$/
    );
    const stamp = immutableFile().slice(0, 14);
    assert.ok(
      stamp > locationsFile().slice(0, 14),
      `${immutableFile()} would run before the locations table it guards`
    );
  });

  it("refuses moving a location to another playset, as the NPC and lore guards do", () => {
    const sql = immutableText();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION private\.reject_playset_location_playset_change\(\)/i,
      "no guard function refuses a location playset change"
    );
    assert.match(
      sql,
      /OLD\.playset_id IS DISTINCT FROM NEW\.playset_id/i,
      "the guard does not compare the old and new playset ids"
    );
    assert.match(
      sql,
      /CREATE TRIGGER\s+playset_locations_playset_immutable/i,
      "no trigger refuses moving a location to another playset"
    );
    assert.match(
      sql,
      /BEFORE UPDATE OF playset_id ON public\.playset_locations/i,
      "the trigger does not fire on playset_id updates"
    );
  });
});
