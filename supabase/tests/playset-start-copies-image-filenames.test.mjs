import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Starting from a playset copies its images into the new world (#373,
// spec #250): the browser copies the image bytes right after the
// start (#486 hands it the path pairs and ends its read grant on
// completion), but the copied world rows must name those images or
// nothing in the campaign can show them. The copy function is
// replaced whole in a new migration, copied from
// 20270110000000_playset_start_image_copy.sql (#486), with the
// locations', NPCs' and lore's image filenames (and a location's map
// background filename) carried onto the copied rows. The live DB
// tests prove the filenames land; this static test keeps the
// migration (and so the behaviour) inside the verified suite.
const copyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_start_copies_image_filenames.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_start_copies_image_filenames.sql migration (#373)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, copyFile()), "utf8");

// The latest start definition (#799): the filename carries now live
// in the per-kind copy functions of the newest migration defining
// start_campaign_from_playset, so the same rules are re-checked there.
// The plain CREATE FUNCTION spelling is deliberate: migrations
// after #799 replace the dispatching function in place (CREATE OR
// REPLACE, #811, #812) and carry no per-kind bodies, so #799 stays
// the latest definition of those functions (#812 review).
const latestStartText = () => {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .filter((f) =>
      readFileSync(join(dir, f), "utf8").includes(
        "CREATE FUNCTION public.start_campaign_from_playset"
      )
    );
  assert.ok(files.length > 0, "no migration defines start_campaign_from_playset");
  return readFileSync(join(dir, files[files.length - 1]), "utf8");
};

describe("playset start copies image filenames migration (#373)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the previous copy function", () => {
    assert.match(copyFile(), /^\d{14}_playset_start_copies_image_filenames\.sql$/);
    const stamp = copyFile().slice(0, 14);
    assert.ok(
      stamp > "20270110000000",
      `${copyFile()} would run before the copy function it replaces`
    );
  });

  it("replaces the copy function whole, still returning the start id and image pairs as a signed-in-only security definer", () => {
    const sql = text();
    assert.match(
      sql,
      /DROP FUNCTION IF EXISTS public\.start_campaign_from_playset\(text, text, text, text\)/i,
      "the old copy function is not dropped before its replacement"
    );
    assert.match(
      sql,
      /CREATE FUNCTION public\.start_campaign_from_playset\s*\([\s\S]*?RETURNS TABLE \(campaign_id uuid, world_id uuid, playset_start_id uuid, image_copies jsonb\)/i,
      "the copy function does not return the campaign, world, start id and image pairs"
    );
    assert.match(
      sql,
      /SECURITY DEFINER\s+SET search_path = ''/i,
      "the copy function is not a definer with a pinned empty search_path"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.start_campaign_from_playset\(text, text, text, text\) FROM PUBLIC, anon/i,
      "signed-out callers are not revoked from the copy function"
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.start_campaign_from_playset\(text, text, text, text\) TO authenticated/i,
      "signed-in callers are not granted the copy function"
    );
  });

  it("carries each copied location's image filenames and map background filename onto its world row", () => {
    const sql = text();
    const insert =
      /INSERT INTO public\.world_locations \(([\s\S]*?)\)\s*SELECT([\s\S]*?)FROM public\.playset_locations src/i.exec(
        sql
      );
    assert.ok(insert, "no world_locations copy insert");
    assert.match(insert[1], /\bimage_filenames\b/i, "the locations insert omits image_filenames");
    assert.match(
      insert[1],
      /\bmap_background_image_filename\b/i,
      "the locations insert omits map_background_image_filename"
    );
    assert.match(
      insert[2],
      /src\.image_filenames/i,
      "the locations insert does not carry the playset filenames"
    );
    assert.match(
      insert[2],
      /src\.map_background_image_filename/i,
      "the locations insert does not carry the playset map background"
    );
  });

  it("carries each copied NPC's and lore's image filenames onto its world row", () => {
    const sql = text();
    for (const table of ["world_npcs", "world_lore"]) {
      const insert = new RegExp(
        `INSERT INTO public\\.${table} \\(([\\s\\S]*?)\\)\\s*SELECT([\\s\\S]*?)FROM public\\.playset_${table.slice(6)} src`,
        "i"
      ).exec(sql);
      assert.ok(insert, `no ${table} copy insert`);
      assert.match(
        insert[1],
        /\bimage_filenames\b/i,
        `the ${table} insert omits image_filenames`
      );
      assert.match(
        insert[2],
        /src\.image_filenames/i,
        `the ${table} insert does not carry the playset filenames`
      );
    }
  });

  it("still carries the filenames in the per-kind copy functions of the latest start definition (#799)", () => {
    const sql = latestStartText();
    for (const table of ["world_locations", "world_npcs", "world_lore"]) {
      const insert = new RegExp(
        `INSERT INTO public\\.${table} \\(([\\s\\S]*?)\\)\\s*SELECT([\\s\\S]*?)FROM public\\.playset_${table.slice(6)} src`,
        "i"
      ).exec(sql);
      assert.ok(insert, `no ${table} copy insert in the latest definition`);
      assert.match(insert[1], /\bimage_filenames\b/i, `the latest ${table} insert omits image_filenames`);
      assert.match(insert[2], /src\.image_filenames/i, `the latest ${table} insert does not carry the playset filenames`);
    }
    assert.match(sql, /src\.map_background_image_filename/i, "the latest locations copy drops the map background");
  });
});
