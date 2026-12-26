import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Applying a playset proposal writes its item in one step (#379,
// part of spec #250; decisions #330, #388): one creator-only
// database function takes the pending proposal's message and the
// item (kind, name, voice or parent, GM details, both notes'
// contents as base64 Yjs), writes the item, its GM details, its
// public and GM-only notes and their contents, and marks the
// proposal applied in the same transaction. It refuses a caller
// who is not the playset's creator, a message that is not a
// pending proposal in the caller's conversation on this playset,
// and an item shape it cannot write (a location whose parent
// belongs to another playset), writing nothing.
const applyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_proposal_apply.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_proposal_apply.sql"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, applyFile()), "utf8");

describe("playset proposal apply migration (#379)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the tables it builds on", () => {
    assert.match(applyFile(), /^\d{14}_playset_proposal_apply\.sql$/);
    const stamp = applyFile().slice(0, 14);
    for (const predecessor of [
      // The playsets table whose creator the function checks.
      "20261225000000_playsets.sql",
      // The item tables the function writes.
      "20261230000000_playset_locations.sql",
      "20270101000000_playset_npcs.sql",
      "20270102000000_playset_lore.sql",
      // The builder conversations whose messages it marks applied,
      // and their playset target.
      "20261215120000_builder_conversations.sql",
      "20270112000000_builder_playset_target.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${applyFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("defines apply_playset_proposal(message id, item) returning the created item, executable only by signed-in users", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.apply_playset_proposal\(\s*p_proposal_message_id uuid,\s*p_item jsonb\s*\)\s*RETURNS TABLE \(item_id uuid, item_kind text\)/i
    );
    assert.match(sql, /SECURITY DEFINER/i);
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.apply_playset_proposal\(uuid, jsonb\) FROM PUBLIC, anon/i
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.apply_playset_proposal\(uuid, jsonb\) TO authenticated/i
    );
  });

  it("locks the pending proposal in the caller's playset conversation and refuses anyone but the playset's creator", () => {
    const sql = text();
    assert.match(
      sql,
      /c\.owner_id = \(select auth\.uid\(\)\)[\s\S]*?c\.playset_id IS NOT NULL[\s\S]*?FOR UPDATE OF m/i,
      "the proposal is not locked as a pending proposal in the caller's conversation on a playset"
    );
    assert.match(
      sql,
      /that proposal is not in your conversation on this playset/i
    );
    assert.match(
      sql,
      /v_creator IS DISTINCT FROM \(select auth\.uid\(\)\)[\s\S]*?only the playset creator can apply a proposal/i
    );
    assert.match(
      sql,
      /v_proposal_state IS DISTINCT FROM 'pending'[\s\S]*?only a pending proposal can be applied/i
    );
  });

  it("writes each kind with its GM details, both notes and their contents, and marks the proposal applied in the same function", () => {
    const sql = text();
    for (const table of [
      "INSERT INTO public.playset_npcs",
      "INSERT INTO public.playset_npc_gm_details",
      "INSERT INTO public.playset_locations",
      "INSERT INTO public.playset_location_gm_details",
      "INSERT INTO public.playset_lore",
      "INSERT INTO public.playset_notes",
      "INSERT INTO public.playset_note_contents",
    ]) {
      assert.ok(sql.includes(table), `the apply function never writes ${table}`);
    }
    assert.match(
      sql,
      /UPDATE public\.builder_messages\s+SET proposal_state = 'applied'/i,
      "the apply function does not mark the proposal applied"
    );
    // One public and one GM-only note per write.
    assert.match(sql, /VALUES \(v_playset_id, v_location_id, v_npc_id, v_lore_id, false\)/i);
    assert.match(sql, /VALUES \(v_playset_id, v_location_id, v_npc_id, v_lore_id, true\)/i);
  });

  it("refuses GM detail fields of the wrong shape and a malformed parent id, rather than coercing them", () => {
    const sql = text();
    assert.match(
      sql,
      /a playset item gmDetails field must be text/i,
      "a non-text GM detail scalar is not refused"
    );
    assert.match(
      sql,
      /a location proposal gmDetails fields must be an object/i,
      "a location fields value that is not an object of texts is not refused"
    );
    assert.match(
      sql,
      /a location parent must be a location id/i,
      "a malformed parent location id is not refused cleanly"
    );
  });

  it("is additive: no table or column drops, no data deletes", () => {
    const sql = text();
    assert.ok(!/DROP\s+(TABLE|COLUMN)/i.test(sql), "migration is not additive");
    assert.ok(!/DELETE\s+FROM|TRUNCATE/i.test(sql), "migration removes data");
  });
});
