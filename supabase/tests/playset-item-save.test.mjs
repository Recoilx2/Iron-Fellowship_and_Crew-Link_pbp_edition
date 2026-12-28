import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The hand save of one adventure item (#771, spec #707): one
// creator-only database function saves an NPC, a place, a lore entry
// or a random table by hand in one transaction -- inserting under a
// form-chosen id or updating the same kind with that id in the same
// adventure, upserting GM details and both notes so a repeat save
// never duplicates, and refusing an id from another adventure or
// another kind. It runs after the shared item checks it calls.
const saveFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_save_playset_item.sql")
  );
  assert.equal(files.length, 1, "expected one *_save_playset_item.sql");
  return files[0];
};

const text = () => readFileSync(join(dir, saveFile()), "utf8");

describe("save playset item migration (#771)", () => {
  it("follows the naming convention and sorts after the shared checks' migration", () => {
    assert.equal(saveFile(), "20270120010000_save_playset_item.sql");
    const stamp = saveFile().slice(0, 14);
    for (const predecessor of [
      "20270116000000_playset_proposal_apply.sql",
      "20270117000000_playset_proposal_apply_tables.sql",
      "20270119000000_playset_proposal_apply_map_image.sql",
      "20270120000000_playset_item_checks.sql",
    ]) {
      assert.ok(
        stamp >= predecessor.slice(0, 14),
        `${saveFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("defines save_playset_item(adventure id, item) returning the saved id and kind, executable only by signed-in users", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.save_playset_item\(\s*p_playset_id uuid,\s*p_item jsonb\s*\)\s*RETURNS TABLE \(item_id uuid, item_kind text\)/i
    );
    assert.match(sql, /SECURITY DEFINER/i);
    assert.match(sql, /SET search_path = ''/i);
    assert.match(sql, /auth\.uid\(\)/i);
    assert.match(sql, /USING ERRCODE = '42501'/i);
    assert.match(sql, /USING ERRCODE = '23514'/i);
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.save_playset_item\(uuid, jsonb\) FROM PUBLIC, anon/i
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.save_playset_item\(uuid, jsonb\) TO authenticated/i
    );
    assert.ok(
      !/GRANT EXECUTE ON FUNCTION public\.save_playset_item\(uuid, jsonb\) TO anon\b/i.test(sql),
      "the hand save is granted to signed-out users"
    );
  });

  it("runs the shared private item check and only saves the four item kinds", () => {
    const sql = text();
    assert.match(
      sql,
      /private\.check_playset_item\(/i,
      "the hand save does not run the shared item check"
    );
    for (const kind of ["npc", "location", "lore", "random-table"]) {
      assert.ok(sql.includes(`'${kind}'`), `the hand save does not write a ${kind}`);
    }
    assert.match(sql, /only an npc, location, lore or random-table/i);
    // The hand save writes through the shared write (#725,
    // recreated above with its hand-save mode), not a second
    // writer of its own: the wrapper's only write is that call,
    // and the shared write itself stays granted to nobody.
    assert.match(
      sql,
      /private\.write_playset_item\(v_playset_id, p_item\)/i,
      "the hand save does not run the shared item write"
    );
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION private\.write_playset_item\(\s*p_playset_id text,\s*p_item jsonb\s*\)\s*RETURNS TABLE \(item_id uuid, item_kind text\)/i,
      "the shared item write is not recreated with the hand-save mode"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.write_playset_item\(text, jsonb\) FROM PUBLIC, anon, authenticated/i
    );
  });

  it("reads the form-chosen id and the sharing flag from the item and sets sharing from it", () => {
    const sql = text();
    assert.match(sql, /sharedWithPlayers/i);
    assert.match(sql, /shared_with_players\s*=\s*v_shared/i);
    assert.match(sql, /shared_with_players\)/i);
  });

  it("refuses an id belonging to another adventure or to another kind", () => {
    const sql = text();
    assert.match(sql, /belongs to another playset/i);
    assert.match(sql, /already names/i);
  });

  it("upserts GM details and note contents so a repeat save never duplicates, and keeps one note per side", () => {
    const sql = text();
    assert.match(sql, /ON CONFLICT \(npc_id\) DO UPDATE/i);
    assert.match(sql, /ON CONFLICT \(location_id\) DO UPDATE/i);
    assert.match(sql, /ON CONFLICT \(note_id\) DO UPDATE/i);
    assert.match(sql, /playset_notes/i);
    assert.match(sql, /playset_note_contents/i);
  });

  it("on a location update changes only the carried fields, leaving the map, map background, pictures and parent untouched", () => {
    const sql = text();
    // The location UPDATE sets the name and sharing only: it must
    // not assign the map, its background, the pictures or the parent.
    const update = sql.match(
      /UPDATE public\.playset_locations\s+SET\s+name[\s\S]*?WHERE id = v_item_id/i
    );
    assert.ok(update, "no location update by the given id");
    assert.ok(
      !/parent_location_id|map_background_image_filename|image_filenames|\bmap\s*=/i.test(
        update[0]
      ),
      "the location update touches the map, background, pictures or parent"
    );
  });

  it("is additive: no row-rule, table or column changes", () => {
    const sql = text();
    assert.ok(!/DROP\s+(TABLE|COLUMN|POLICY)/i.test(sql), "migration drops something");
    assert.ok(!/CREATE POLICY|ALTER TABLE.*ROW LEVEL/i.test(sql), "migration changes a row rule");
    assert.ok(!/DELETE\s+FROM|TRUNCATE/i.test(sql), "migration removes data");
  });
});
