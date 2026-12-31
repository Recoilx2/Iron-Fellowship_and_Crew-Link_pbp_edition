import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Starting a campaign from a playset runs one copy function per kind
// from an ordered list (#799, spec #708): the former inline blocks of
// start_campaign_from_playset move unchanged into private copy
// functions (places with GM details and hex maps, NPCs, lore, random
// tables, plot steps undone, notes), and the start function keeps
// the campaign/world/filter/start-record/image-pairs work while
// running every listed step in position order. This static test pins
// the step list's positions, the no-grants shape of the private
// helpers and the list, and that each moved insert still lives in its
// copy function; the live tests prove the copies end to end.
const copyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_copy_steps.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_copy_steps.sql migration (#799)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, copyFile()), "utf8");

// The slice of the migration defining one function, from its CREATE
// FUNCTION line up to the next CREATE FUNCTION (or end of file).
const functionSection = (sql, qualifiedName) => {
  const marker = `CREATE FUNCTION ${qualifiedName}`;
  const start = sql.indexOf(marker);
  assert.ok(start >= 0, `${qualifiedName} is not defined`);
  const rest = sql.slice(start + marker.length);
  const next = rest.search(/CREATE FUNCTION (?:public|private)\./);
  return next >= 0 ? rest.slice(0, next) : rest;
};

const KINDS = [
  [20, "places", "copy_playset_places"],
  [30, "npcs", "copy_playset_npcs"],
  [40, "lore", "copy_playset_lore"],
  [50, "random_tables", "copy_playset_random_tables"],
  [95, "plot_steps", "copy_playset_plot_steps"],
  [100, "notes", "copy_playset_notes"],
];

describe("playset copy steps migration (#799)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the latest start function", () => {
    assert.match(copyFile(), /^\d{14}_playset_copy_steps\.sql$/);
    const stamp = copyFile().slice(0, 14);
    assert.ok(
      stamp > "20270122000000",
      `${copyFile()} would run before the start function it replaces`
    );
  });

  it("lists one row per existing kind at the agreed positions, leaving room for the new kinds", () => {
    const sql = text();
    const insert =
      /INSERT INTO private\.playset_copy_steps \(position, kind, function_name\) VALUES([\s\S]*?);/i.exec(
        sql
      );
    assert.ok(insert, "no playset_copy_steps rows are inserted");
    const rows = [
      ...insert[1].matchAll(
        /\(\s*(\d+)\s*,\s*'([^']+)'\s*,\s*'([^']+)'\s*\)/g
      ),
    ].map((m) => [Number(m[1]), m[2], m[3]]);
    assert.deepEqual(
      rows,
      KINDS,
      "the step list does not hold exactly the existing kinds at their positions"
    );
  });

  it("keeps the step list private with no grants to app roles", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE TABLE IF NOT EXISTS private\.playset_copy_steps\s*\(/i,
      "the step list is not a private table"
    );
    assert.match(
      sql,
      /REVOKE ALL ON TABLE private\.playset_copy_steps FROM PUBLIC, anon, authenticated/i,
      "the step list is not revoked from PUBLIC, anon and authenticated"
    );
    assert.ok(
      !/GRANT[^;]*ON (?:TABLE )?private\.playset_copy_steps/i.test(sql),
      "the step list is granted to an app role"
    );
  });

  it("gives each copy function the agreed signature, a pinned empty search path and no grants", () => {
    const sql = text();
    for (const [, , fn] of KINDS) {
      const section = functionSection(sql, `private.${fn}`);
      assert.match(
        section,
        new RegExp(
          `^\\(\\s*pid text,\\s*new_world_id uuid\\s*\\)\\s*RETURNS void\\s*LANGUAGE plpgsql\\s*SET search_path = ''`,
          "i"
        ),
        `${fn} does not take (pid text, new_world_id uuid) returning void with an empty search path`
      );
      assert.match(
        sql,
        new RegExp(
          `REVOKE EXECUTE ON FUNCTION private\\.${fn}\\(text, uuid\\) FROM PUBLIC, anon, authenticated`,
          "i"
        ),
        `${fn} is not revoked from PUBLIC, anon and authenticated`
      );
      assert.ok(
        !new RegExp(
          `GRANT[^;]*EXECUTE ON FUNCTION private\\.${fn}\\(`,
          "i"
        ).test(sql),
        `${fn} is granted to an app role`
      );
    }
    // Only the start function is a security definer: the copy
    // functions run inside its definer context as private helpers.
    assert.equal(
      (sql.match(/SECURITY DEFINER/g) ?? []).length,
      1,
      "a copy function, not just the start function, is a security definer"
    );
    assert.ok(
      !/\bmd5\b|\bsha1\b/i.test(sql),
      "this migration uses a forbidden hash for copy ids"
    );
  });

  it("keeps the start function signature, return columns, security definer, empty search path and caller check", () => {
    const sql = text();
    assert.match(
      sql,
      /DROP FUNCTION IF EXISTS public\.start_campaign_from_playset\(text, text, text, text\)/i,
      "the old start function is not dropped before its replacement"
    );
    assert.match(
      sql,
      /CREATE FUNCTION public\.start_campaign_from_playset\s*\(\s*pid text,\s*cname text,\s*ctype text,\s*cruleset text DEFAULT 'classic'\s*\)\s*RETURNS TABLE \(campaign_id uuid, world_id uuid, playset_start_id uuid, image_copies jsonb\)/i,
      "the start function's parameters or return columns changed"
    );
    assert.match(
      sql,
      /SECURITY DEFINER\s+SET search_path = ''/i,
      "the start function is not a definer with a pinned empty search_path"
    );
    assert.match(
      sql,
      /RAISE EXCEPTION 'must be signed in to start a campaign from a playset'\s+USING ERRCODE = '42501'/i,
      "signed-out callers are not refused by the start function"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.start_campaign_from_playset\(text, text, text, text\) FROM PUBLIC, anon/i,
      "signed-out callers are not revoked from the start function"
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.start_campaign_from_playset\(text, text, text, text\) TO authenticated/i,
      "signed-in callers are not granted the start function"
    );
  });

  it("runs every listed copy step in order through EXECUTE format with the ids as parameters, and still creates the campaign, world, filter, start record and image pairs", () => {
    const sql = text();
    const start = functionSection(
      sql,
      "public.start_campaign_from_playset"
    );
    assert.match(
      start,
      /public\.create_campaign\(cname, ctype, cruleset\)/,
      "the start function no longer creates the campaign"
    );
    assert.match(
      start,
      /UPDATE public\.campaigns c\s+SET world_id = new_world_id,\s+content_filter = playset_content_filter\s+WHERE c\.id = new_campaign_id/i,
      "the start function no longer carries the playset's content filter"
    );
    assert.match(
      start,
      /FOR step IN SELECT s\.function_name FROM private\.playset_copy_steps s\s+ORDER BY s\.position\s+LOOP/i,
      "the start function does not walk the step list in position order"
    );
    assert.match(
      start,
      /EXECUTE format\('SELECT private\.%I\(\$1, \$2\)', step\.function_name\)\s+USING pid, new_world_id/i,
      "the start function does not call each listed function by its stored name with the ids as parameters"
    );
    assert.match(
      start,
      /INSERT INTO public\.playset_starts \(playset_id, campaign_id, world_id, starting_gm_id\)\s+VALUES \(pid, new_campaign_id, new_world_id, caller\)/i,
      "the start function no longer writes the start record"
    );
    assert.match(
      start,
      /jsonb_agg\(pair ORDER BY pair ->> 'sourcePath', pair ->> 'targetPath'\)/i,
      "the start function no longer returns the image copy pairs"
    );
    assert.ok(
      !/INSERT INTO public\.world_(locations|location_gm_details|npcs|npc_gm_details|lore|random_tables|plot_steps|notes|note_contents)\b/i.test(
        start
      ),
      "a copy insert still lives inline in the start function"
    );
  });

  it("copies places with GM details and hex-map cells, remapping links and dropping ids that name nothing", () => {
    const section = functionSection(text(), "private.copy_playset_places");
    assert.match(
      section,
      /INSERT INTO public\.world_locations \([^)]*image_filenames[^)]*map_background_image_filename[\s\S]*?FROM public\.playset_locations src\s+WHERE src\.playset_id = pid/i,
      "places do not copy locations with image filenames and map backgrounds"
    );
    assert.match(
      section,
      /private\.playset_copy_id\(new_world_id, 'location', src\.id\)/,
      "places do not get deterministic copy ids"
    );
    assert.match(
      section,
      /JOIN public\.playset_locations named\s+ON named\.id::text = wanted\.wid\s+AND named\.playset_id = pid/i,
      "hex-map cells do not drop ids naming no location of this playset"
    );
    assert.match(
      section,
      /UPDATE public\.world_locations w\s+SET parent_location_id = private\.playset_copy_id\(new_world_id, 'location', src\.parent_location_id\)/i,
      "location parents are not remapped below the copies"
    );
    assert.match(
      section,
      /INSERT INTO public\.world_location_gm_details[\s\S]*?FROM public\.playset_location_gm_details src\s+JOIN public\.playset_locations item ON item\.id = src\.location_id\s+WHERE item\.playset_id = pid/i,
      "places do not copy their GM details"
    );
  });

  it("copies NPCs with GM details, remapping the last location and clearing one that names nothing", () => {
    const section = functionSection(text(), "private.copy_playset_npcs");
    assert.match(
      section,
      /INSERT INTO public\.world_npcs[\s\S]*?private\.playset_copy_id\(new_world_id, 'npc', src\.id\)[\s\S]*?FROM public\.playset_locations named\s+WHERE named\.id::text = src\.last_location_id\s+AND named\.playset_id = pid[\s\S]*?FROM public\.playset_npcs src\s+WHERE src\.playset_id = pid/i,
      "NPCs do not copy with deterministic ids and a remapped last location that drops when it names nothing"
    );
    assert.match(
      section,
      /INSERT INTO public\.world_npc_gm_details[\s\S]*?FROM public\.playset_npc_gm_details src\s+JOIN public\.playset_npcs item ON item\.id = src\.npc_id\s+WHERE item\.playset_id = pid/i,
      "NPCs do not copy their GM details"
    );
  });

  it("copies lore, random tables and plot steps (undone) with deterministic ids", () => {
    const sql = text();
    const lore = functionSection(sql, "private.copy_playset_lore");
    assert.match(
      lore,
      /INSERT INTO public\.world_lore[\s\S]*?private\.playset_copy_id\(new_world_id, 'lore', src\.id\)[\s\S]*?FROM public\.playset_lore src\s+WHERE src\.playset_id = pid/i,
      "lore is not copied with deterministic ids"
    );
    const tables = functionSection(sql, "private.copy_playset_random_tables");
    assert.match(
      tables,
      /INSERT INTO public\.world_random_tables \([^)]*shared_with_players[^)]*die_size[^)]*rows\s*\)[\s\S]*?private\.playset_copy_id\(new_world_id, 'random_table', src\.id\)[\s\S]*?src\.shared_with_players,\s*src\.die_size,\s*src\.rows[\s\S]*?FROM public\.playset_random_tables src\s+WHERE src\.playset_id = pid/i,
      "random tables are not copied with sharing flags, die sizes and rows kept"
    );
    const steps = functionSection(sql, "private.copy_playset_plot_steps");
    assert.match(
      steps,
      /INSERT INTO public\.world_plot_steps[\s\S]*?private\.playset_copy_id\(new_world_id, 'plot_step', src\.id\)[\s\S]*?src\.title, src\.summary, src\.details,\s*src\.sort_order, false[\s\S]*?FROM public\.playset_plot_steps src\s+WHERE src\.playset_id = pid/i,
      "plot steps are not copied in order with done flags cleared"
    );
  });

  it("copies notes with their contents last, links remapped to the copies", () => {
    const section = functionSection(text(), "private.copy_playset_notes");
    assert.match(
      section,
      /INSERT INTO public\.world_notes \([^)]*location_id[^)]*lore_id[^)]*npc_id[^)]*gm_only\s*\)[\s\S]*?private\.playset_copy_id\(new_world_id, 'note', src\.id\)[\s\S]*?private\.playset_copy_id\(new_world_id, 'location', src\.location_id\)[\s\S]*?private\.playset_copy_id\(new_world_id, 'lore', src\.lore_id\)[\s\S]*?private\.playset_copy_id\(new_world_id, 'npc', src\.npc_id\)[\s\S]*?FROM public\.playset_notes src\s+WHERE src\.playset_id = pid/i,
      "notes are not copied with their parent links remapped"
    );
    assert.match(
      section,
      /INSERT INTO public\.world_note_contents \(note_id, content\)[\s\S]*?FROM public\.playset_note_contents src\s+JOIN public\.playset_notes note ON note\.id = src\.note_id\s+WHERE note\.playset_id = pid/i,
      "notes do not copy their contents"
    );
  });
});
