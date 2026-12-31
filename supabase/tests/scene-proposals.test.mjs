import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Scene proposals (#866, spec #708 story 21): the new migration
// recreates the builder's apply (and the shared private item check
// and write under it) so a scene proposal lands at the end of the
// adventure's first chapter -- a new "Story" chapter when it has
// none -- and a pending plot-step proposal applies the same way,
// its summary as the intent and its GM-only details as the notes.
// Every other kind's behaviour and refusals stay as Spec 1 (#707)
// left them.
const migrationFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_scene_proposals.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_scene_proposals.sql"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, migrationFile()), "utf8");

describe("scene proposals migration (#866)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the chapters/scenes and Spec 1 migrations", () => {
    assert.match(migrationFile(), /^\d{14}_scene_proposals\.sql$/);
    const stamp = migrationFile().slice(0, 14);
    for (const predecessor of [
      // The chapters and scenes tables a scene lands in (#819).
      "20270301120000_chapters_scenes.sql",
      // Spec 1's latest staging migration.
      "20270301160000_adventure_staging.sql",
      // The shared item checks and hand save this recreates on top of.
      "20270120000000_playset_item_checks.sql",
      "20270120010000_save_playset_item.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${migrationFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("recreates apply_playset_proposal signed-in only, with the caller check and the private helpers ungranted", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.apply_playset_proposal\(/i
    );
    assert.match(
      sql,
      /SECURITY DEFINER\s+SET search_path = ''/i
    );
    assert.match(sql, /auth\.uid\(\)/i);
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.apply_playset_proposal\(uuid, jsonb\) TO authenticated/i
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.apply_playset_proposal\(uuid, jsonb\) FROM PUBLIC, anon/i
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.check_playset_item\(jsonb\) FROM PUBLIC, anon, authenticated/i
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.write_playset_item\(text, jsonb\) FROM PUBLIC, anon, authenticated/i
    );
  });

  it("checks a scene proposal's title and text fields, still reading a plot step's summary and details as text", () => {
    const sql = text();
    assert.match(sql, /'scene'/);
    assert.match(sql, /a scene proposal must have a title/i);
    assert.match(sql, /a scene proposal opening must be text/i);
    assert.match(sql, /a scene proposal stakes must be text/i);
    assert.match(sql, /a scene proposal intent must be text/i);
    assert.match(sql, /a scene proposal notes must be text/i);
    assert.match(sql, /a plot-step proposal must have a title/i);
    assert.match(sql, /a plot-step proposal summary must be text/i);
    assert.match(sql, /a plot-step proposal details must be text/i);
  });

  it("writes a scene at the end of the first chapter, making a Story chapter when there is none, under the playset row lock", () => {
    const sql = text();
    assert.match(
      sql,
      /PERFORM id FROM public\.playsets WHERE id = p_playset_id FOR UPDATE;[\s\S]*?INSERT INTO public\.playset_scenes/i,
      "a scene's order is not taken under the playset row lock"
    );
    assert.match(
      sql,
      /ORDER BY c\.sort_order ASC/i,
      "the first chapter is not taken by order"
    );
    assert.match(
      sql,
      /INSERT INTO public\.playset_chapters[\s\S]*?'Story'/i,
      "no Story chapter is made when the adventure has none"
    );
    assert.match(
      sql,
      /INSERT INTO public\.playset_scenes[\s\S]*?coalesce\(max\(sort_order\),\s*-1\)\s*\+\s*1/i,
      "a scene is not written after the chapter's existing scenes"
    );
  });

  it("reads a pending plot step as a scene: summary to intent, GM-only details to notes", () => {
    const sql = text();
    assert.match(sql, /v_kind = 'scene'[\s\S]*?p_item ->> 'intent'/i);
    assert.match(sql, /ELSE p_item ->> 'summary'/i);
    assert.match(sql, /v_kind = 'scene'[\s\S]*?p_item ->> 'notes'/i);
    assert.match(sql, /ELSE p_item ->> 'details'/i);
  });

  it("keeps every other kind's write: NPC, location, lore, random table and introduction", () => {
    const sql = text();
    assert.match(sql, /INSERT INTO public\.playset_npcs/i);
    assert.match(sql, /INSERT INTO public\.playset_locations/i);
    assert.match(sql, /INSERT INTO public\.playset_lore/i);
    assert.match(sql, /INSERT INTO public\.playset_random_tables/i);
    assert.match(
      sql,
      /UPDATE public\.playsets\s+SET introduction =/i
    );
    assert.match(
      sql,
      /UPDATE public\.builder_messages\s+SET proposal_state = 'applied'/i,
      "the apply function does not mark the proposal applied"
    );
  });

  it("is additive: no table or column drops, no data deletes", () => {
    const sql = text();
    assert.ok(!/DROP\s+(TABLE|COLUMN)/i.test(sql), "migration is not additive");
    assert.ok(!/DELETE\s+FROM|TRUNCATE/i.test(sql), "migration removes data");
  });
});
