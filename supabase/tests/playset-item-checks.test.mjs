import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The shared playset item checks (#725, spec #707): the item shape
// checks and writes move out of apply_playset_proposal into private
// functions the hand save will call too, every new adventure item
// starts hidden from players, and an applied NPC proposal writes
// its rank. Behaviour otherwise stays as the apply function it
// recreates (#379, #380, #383) had it.
const itemChecksFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_item_checks.sql")
  );
  assert.equal(files.length, 1, "expected one *_playset_item_checks.sql");
  return files[0];
};

const text = () => readFileSync(join(dir, itemChecksFile()), "utf8");

describe("playset item checks migration (#725)", () => {
  it("follows the naming convention and sorts after the apply function it recreates", () => {
    assert.equal(itemChecksFile(), "20270120000000_playset_item_checks.sql");
    const stamp = itemChecksFile().slice(0, 14);
    for (const predecessor of [
      "20270116000000_playset_proposal_apply.sql",
      "20270117000000_playset_proposal_apply_tables.sql",
      "20270119000000_playset_proposal_apply_map_image.sql",
    ]) {
      assert.ok(
        stamp >= predecessor.slice(0, 14),
        `${itemChecksFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("defines the private item check and write functions, granted to nobody", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION private\.check_playset_item\(\s*p_item jsonb\s*\)\s*RETURNS text/i
    );
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION private\.write_playset_item\(\s*p_playset_id text,\s*p_item jsonb\s*\)\s*RETURNS TABLE \(item_id uuid, item_kind text\)/i
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.check_playset_item\(jsonb\) FROM PUBLIC, anon, authenticated/i
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.write_playset_item\(text, jsonb\) FROM PUBLIC, anon, authenticated/i
    );
    assert.ok(
      !/GRANT EXECUTE ON FUNCTION private\./i.test(sql),
      "a private item function is granted to somebody"
    );
  });

  it("recreates the apply function on top of them, keeping its security settings", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.apply_playset_proposal\(\s*p_proposal_message_id uuid,\s*p_item jsonb\s*\)\s*RETURNS TABLE \(item_id uuid, item_kind text\)/i
    );
    assert.match(sql, /SECURITY DEFINER/i);
    assert.match(sql, /SET search_path = ''/i);
    assert.match(sql, /auth\.uid\(\)/i);
    assert.match(sql, /USING ERRCODE = '42501'/i);
    assert.match(sql, /USING ERRCODE = '23514'/i);
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.apply_playset_proposal\(uuid, jsonb\) FROM PUBLIC, anon/i
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.apply_playset_proposal\(uuid, jsonb\) TO authenticated/i
    );
    assert.match(
      sql,
      /private\.check_playset_item\(p_item\)/i,
      "apply does not run the shared item check"
    );
    assert.match(
      sql,
      /private\.write_playset_item\(v_playset_id, p_item\)/i,
      "apply does not run the shared item write"
    );
  });

  it("sets shared_with_players to default false on the four adventure item tables", () => {
    const sql = text();
    for (const table of [
      "playset_npcs",
      "playset_locations",
      "playset_lore",
      "playset_random_tables",
    ]) {
      assert.match(
        sql,
        new RegExp(
          `ALTER TABLE public\\.${table}\\s+ALTER COLUMN shared_with_players SET DEFAULT false`,
          "i"
        ),
        `${table} does not default to hidden`
      );
    }
  });

  it("writes applied items hidden and an NPC proposal's rank", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO public\.playset_npcs\s*\(\s*playset_id, name, voice, rank, shared_with_players\s*\)/i,
      "the NPC write does not carry its rank and a hidden start"
    );
    assert.match(
      sql,
      /INSERT INTO public\.playset_locations[\s\S]*?map_background_image_filename, shared_with_players\s*\)/i,
      "the location write does not start hidden"
    );
    assert.match(
      sql,
      /INSERT INTO public\.playset_lore\s*\(\s*playset_id, name, shared_with_players\s*\)/i,
      "the lore write does not start hidden"
    );
    assert.match(
      sql,
      /INSERT INTO public\.playset_random_tables\s*\(\s*playset_id, name, die_size, rows, shared_with_players\s*\)/i,
      "the random table write does not start hidden"
    );
    assert.match(
      sql,
      /'troublesome', 'dangerous', 'formidable', 'extreme', 'epic'/i,
      "no NPC rank list refuses other values"
    );
    assert.match(sql, /only an npc proposal has a rank/i);
  });

  it("is additive: no table or column drops, no data deletes or updates to existing rows' sharing", () => {
    const sql = text();
    assert.ok(!/DROP\s+(TABLE|COLUMN)/i.test(sql), "migration is not additive");
    assert.ok(!/DELETE\s+FROM|TRUNCATE/i.test(sql), "migration removes data");
    assert.ok(
      !/UPDATE\s+public\.playset_(npcs|locations|lore|random_tables)/i.test(sql),
      "migration rewrites existing rows instead of only the default"
    );
  });
});
