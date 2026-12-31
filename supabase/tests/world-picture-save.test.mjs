import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// World picture save (#814, spec #708): one SECURITY DEFINER function
// lets a world's GMs add a world_pictures record for a file in the
// world's own folder or its own adventure's folder, or update a
// record's caption, tags and kind -- never its file, preview, digest
// or hidden flag (Reveal/Hide own visibility; a new record starts
// hidden). Caller is checked from auth.uid() as a world GM (42501);
// shape and folder problems are 23514. Executable by signed-in users
// only, revoked from PUBLIC and anon.
const saveFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_save_world_picture.sql")
  );
  assert.equal(files.length, 1, "expected one *_save_world_picture.sql");
  return files[0];
};

const text = () => readFileSync(join(dir, saveFile()), "utf8");

const functionSection = (sql, qualifiedName) => {
  const marker = `CREATE OR REPLACE FUNCTION ${qualifiedName}`;
  const start = sql.indexOf(marker);
  assert.ok(start >= 0, `${qualifiedName} is not defined`);
  const rest = sql.slice(start + marker.length);
  const next = rest.search(/CREATE OR REPLACE FUNCTION (?:public|private)\./);
  return next >= 0 ? rest.slice(0, next) : rest;
};

describe("world picture save migration (#814)", () => {
  it("follows the naming convention on the agreed stamp, after the picture records and world playset link migrations", () => {
    assert.equal(saveFile(), "20270301080000_save_world_picture.sql");
    const stamp = saveFile().slice(0, 14);
    for (const predecessor of [
      "20270301020000_world_playset_link.sql",
      "20270301060000_picture_records.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${saveFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("defines save_world_picture(world id, picture) returning the record id, owner-run with a pinned search path, executable only by signed-in users", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.save_world_picture\(\s*p_world_id uuid,\s*p_picture jsonb\s*\)\s*RETURNS uuid/i
    );
    const section = functionSection(sql, "public.save_world_picture");
    assert.match(section, /SECURITY DEFINER/i);
    assert.match(section, /SET search_path = ''/i);
    assert.match(section, /auth\.uid\(\)/i);
    assert.match(section, /private\.is_world_gm\(p_world_id\)/i);
    assert.match(section, /USING ERRCODE = '42501'/i);
    assert.match(section, /USING ERRCODE = '23514'/i);
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.save_world_picture\(uuid, jsonb\) FROM PUBLIC, anon/i
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.save_world_picture\(uuid, jsonb\) TO authenticated/i
    );
    assert.ok(
      !/GRANT EXECUTE ON FUNCTION public\.save_world_picture\(uuid, jsonb\) TO anon\b/i.test(sql),
      "the save is granted to signed-out users"
    );
  });

  it("keeps every file and preview inside the world's own folder or its own adventure's folder, with no subpath", () => {
    const sql = text();
    const section = functionSection(sql, "public.save_world_picture");
    const helperStart = sql.indexOf("CREATE FUNCTION private.world_picture_name_allowed");
    assert.ok(helperStart >= 0, "the folder helper is not defined");
    const helper = sql.slice(helperStart, sql.indexOf("CREATE OR REPLACE FUNCTION public.save_world_picture"));
    assert.match(
      helper,
      /starts_with\(p_name, 'worlds\/' \|\| p_world_id::text \|\| '\/'\)/i,
      "worlds/<world id>/ folder is not allowed"
    );
    assert.match(
      helper,
      /starts_with\(p_name, 'playsets\/' \|\| p_playset_id \|\| '\/'\)/i,
      "playsets/<the world's adventure id>/ folder is not allowed"
    );
    assert.match(helper, /NOT LIKE '%\/%'/i, "a subpath under a folder is not refused");
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.world_picture_name_allowed\(text, uuid, text\) FROM PUBLIC, anon, authenticated/i,
      "the folder helper is granted to an app role"
    );
    assert.ok(
      (section.match(/private\.world_picture_name_allowed\(/gi) ?? []).length === 2,
      "the save does not check both the file and the preview through the helper"
    );
    assert.match(
      section,
      /SELECT w\.playset_id INTO v_playset_id\s+FROM public\.worlds/i,
      "the world's own adventure is not read from the world row"
    );
  });

  it("starts a new record hidden and never changes an existing record's file, preview, digest or hidden flag", () => {
    const section = functionSection(text(), "public.save_world_picture");
    assert.match(
      section,
      /shared_with_players\s*\)\s*VALUES[\s\S]*?false/i,
      "a new record does not start hidden"
    );
    // Update sets only caption, tags and kind.
    const update = section.match(
      /UPDATE public\.world_pictures\s+SET\s+caption[\s\S]*?WHERE id = v_picture_id/i
    );
    assert.ok(update, "no update of an existing record by the given id");
    assert.ok(
      !/storage_name\s*=|preview_name\s*=|digest\s*=|shared_with_players\s*=/i.test(update[0]),
      "the update assigns file, preview, digest or the hidden flag"
    );
    assert.match(
      section,
      /RAISE EXCEPTION 'a world picture keeps its file, preview, digest and hidden flag; only its caption, tags and kind can change'\s+USING ERRCODE = '23514'/i,
      "a changed file is not refused by name with 23514"
    );
  });

  it("refuses an id belonging to another world and a repeated save updates the one record", () => {
    const section = functionSection(text(), "public.save_world_picture");
    assert.match(section, /belongs to another world/i);
    assert.match(section, /UPDATE public\.world_pictures/i);
    assert.match(section, /INSERT INTO public\.world_pictures/i);
    assert.match(
      section,
      /jsonb_array_elements_text\(p_picture -> 'tags'\)/i,
      "tags are not read as plain text (jsonb elements would store quoted words)"
    );
  });

  it("is additive: no row-rule, table or column changes", () => {
    const sql = text();
    assert.ok(!/DROP\s+(TABLE|COLUMN|POLICY)/i.test(sql), "migration drops something");
    assert.ok(!/CREATE POLICY|ALTER TABLE.*ROW LEVEL/i.test(sql), "migration changes a row rule");
    assert.ok(!/DELETE\s+FROM|TRUNCATE/i.test(sql), "migration removes data");
  });
});
