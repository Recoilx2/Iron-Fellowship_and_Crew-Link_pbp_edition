import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Item picture references (#820, spec #708): places, NPCs and lore
// entries on both sides carry an ordered list of library picture ids,
// and both location tables carry the one picture a place uses as its
// hex map background. Deleting a picture leaves nothing pointing at it
// in the same statement, on both sides, and a picture that is a
// handout's only content is refused rather than emptied. The places,
// NPCs and lore copy functions are re-created to remap the new
// references to their copies at start, dropping ids that name nothing
// in the adventure. The live tests prove the behaviour against a stack;
// this test pins the file's shape.
const MIGRATION = "20270301130000_item_picture_refs.sql";

const text = () => readFileSync(join(dir, MIGRATION), "utf8");

// The slice defining one function, from its CREATE (OR REPLACE)
// FUNCTION line to the next CREATE FUNCTION (or end of file).
const functionSection = (sql, qualifiedName) => {
  const plain = sql.indexOf(`CREATE FUNCTION ${qualifiedName}`);
  const replaced = sql.indexOf(`CREATE OR REPLACE FUNCTION ${qualifiedName}`);
  const marker =
    plain >= 0
      ? `CREATE FUNCTION ${qualifiedName}`
      : replaced >= 0
        ? `CREATE OR REPLACE FUNCTION ${qualifiedName}`
        : null;
  assert.ok(marker, `${qualifiedName} is not defined`);
  const start = sql.indexOf(marker);
  const rest = sql.slice(start + marker.length);
  const next = rest.search(/CREATE (?:OR REPLACE )?FUNCTION (?:public|private)\./);
  return next >= 0 ? rest.slice(0, next) : rest;
};

// The slice adding columns to one table, from its ALTER TABLE line to
// the next ALTER TABLE (or the next statement).
const alterSection = (sql, table) => {
  const marker = `ALTER TABLE public.${table}`;
  const start = sql.indexOf(marker);
  assert.ok(start >= 0, `${table} gains no columns`);
  const rest = sql.slice(start + marker.length);
  const next = rest.search(/ALTER TABLE public\./);
  return next >= 0 ? rest.slice(0, next) : rest;
};

const LIST_TABLES = {
  playset: ["playset_locations", "playset_npcs", "playset_lore", "playset_scenes", "playset_threats"],
  world: ["world_locations", "world_npcs", "world_lore", "world_scenes", "world_threats"],
};

describe("item picture references migration (#820)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the tables it extends", () => {
    assert.ok(
      readdirSync(dir).includes(MIGRATION),
      `${MIGRATION} is not the new migration`
    );
    const stamp = MIGRATION.slice(0, 14);
    for (const earlier of [
      "20270301060000", // the picture records it points at
      "20270301090000", // handouts, whose only-content picture it guards
      "20270301100000", // threats, whose picture list it keeps tidy
      "20270301120000", // chapters and scenes, likewise
    ]) {
      assert.ok(stamp > earlier, `${MIGRATION} would run before ${earlier}`);
    }
  });

  it("adds the ordered picture list to places, NPCs and lore on both sides, and the map background to both location tables", () => {
    const sql = text();
    for (const table of [
      "playset_locations",
      "playset_npcs",
      "playset_lore",
      "world_locations",
      "world_npcs",
      "world_lore",
    ]) {
      assert.match(
        alterSection(sql, table),
        /ADD COLUMN IF NOT EXISTS picture_ids uuid\[\] NOT NULL DEFAULT '\{\}'/,
        `${table} gains no ordered picture list`
      );
    }
    for (const [table, pictureTable] of [
      ["playset_locations", "playset_pictures"],
      ["world_locations", "world_pictures"],
    ]) {
      assert.match(
        alterSection(sql, table),
        new RegExp(
          `ADD COLUMN IF NOT EXISTS map_background_picture_id uuid NULL\\s+REFERENCES public\\.${pictureTable} \\(id\\) ON DELETE SET NULL`,
          "i"
        ),
        `${table} cannot name a library picture as its map background`
      );
    }
    // Nothing is converted or dropped: the old-style names stay.
    assert.ok(
      !/DROP COLUMN|DROP TABLE|UPDATE public\.\w+ SET image_filenames/i.test(sql),
      "the migration converts or drops the old-style image names"
    );
  });

  it("unsets a deleted picture from every list on both sides, in the same statement as the delete", () => {
    const sql = text();
    for (const [side, trigger, unlink] of [
      ["playset", "playset_pictures_unlink", "private.unlink_playset_picture"],
      ["world", "world_pictures_unlink", "private.unlink_world_picture"],
    ]) {
      assert.match(
        sql,
        new RegExp(
          `DROP TRIGGER IF EXISTS ${trigger} ON public\\.${side}_pictures;\\s+CREATE TRIGGER ${trigger}\\s+BEFORE DELETE ON public\\.${side}_pictures\\s+FOR EACH ROW EXECUTE FUNCTION ${unlink.replace(".", "\\.")}\\(\\)`,
          "i"
        ),
        `${side} pictures are deleted without unlinking them`
      );
      const section = functionSection(sql, unlink);
      for (const table of LIST_TABLES[side]) {
        assert.match(
          section,
          new RegExp(
            `UPDATE public\\.${table} SET picture_ids = array_remove\\(picture_ids, OLD\\.id\\)\\s+WHERE OLD\\.id = ANY \\(picture_ids\\)`,
            "i"
          ),
          `${unlink} leaves a ${table} row naming the deleted picture`
        );
      }
      assert.match(
        section,
        new RegExp(
          `UPDATE public\\.${side}_locations SET map_background_picture_id = NULL\\s+WHERE map_background_picture_id = OLD\\.id`,
          "i"
        ),
        `${unlink} leaves a place drawing the deleted picture as its map background`
      );
      assert.match(
        section,
        /SECURITY DEFINER\s+SET search_path = ''/i,
        `${unlink} runs as its caller, so a creator cannot tidy every list it names`
      );
      assert.match(
        sql,
        new RegExp(
          `REVOKE EXECUTE ON FUNCTION ${unlink.replace(".", "\\.")}\\(\\) FROM PUBLIC, anon, authenticated`,
          "i"
        ),
        `${unlink} keeps its grants`
      );
    }
  });

  it("refuses to delete a picture that is a handout's only content, naming the handout, unless its adventure or world is going too", () => {
    const sql = text();
    for (const [side, unlink, parent, handout] of [
      ["playset", "private.unlink_playset_picture", "playsets", "playset_handouts"],
      ["world", "private.unlink_world_picture", "worlds", "world_handouts"],
    ]) {
      const section = functionSection(sql, unlink);
      // Only content: no text, this picture.
      assert.match(
        section,
        new RegExp(
          `SELECT h\\.title INTO handout_title\\s+FROM public\\.${handout} h\\s+WHERE h\\.picture_id = OLD\\.id\\s+AND char_length\\(trim\\(h\\.text\\)\\) = 0`,
          "i"
        ),
        `${unlink} cannot tell a handout that is only its picture`
      );
      // The refusal names the handout and is a shape refusal.
      assert.match(
        section,
        /RAISE EXCEPTION 'the picture is all handout "%" holds', handout_title\s+USING ERRCODE = '23514'/i,
        `${unlink} does not refuse with the handout's title`
      );
      // Set aside while the parent is being deleted: the cascade's own
      // order is not this ticket's to control.
      assert.match(
        section,
        new RegExp(
          `IF EXISTS \\(SELECT 1 FROM public\\.${parent} \\w+ WHERE \\w+\\.id = OLD\\.${side}_id\\) THEN`,
          "i"
        ),
        `${unlink} refuses even while the ${side} itself is being deleted`
      );
    }
  });

  it("remaps place, NPC and lore picture lists and a place's background at start, dropping ids that name nothing", () => {
    const sql = text();
    const remap =
      /COALESCE\(\(\s+SELECT array_agg\(private\.playset_copy_id\(new_world_id, 'picture', named\.id\) ORDER BY wanted\.ord\)\s+FROM unnest\(src\.picture_ids\) WITH ORDINALITY AS wanted\(pic_id, ord\)\s+JOIN public\.playset_pictures named\s+ON named\.id = wanted\.pic_id\s+AND named\.playset_id = pid\s+\), '\{\}'::uuid\[\]\)/i;
    for (const [name, table] of [
      ["private.copy_playset_places", "world_locations"],
      ["private.copy_playset_npcs", "world_npcs"],
      ["private.copy_playset_lore", "world_lore"],
    ]) {
      const section = functionSection(sql, name);
      assert.match(
        section,
        new RegExp(
          `INSERT INTO public\\.${table} \\([^)]*picture_ids[^)]*\\)`,
          "i"
        ),
        `${name} does not copy the ordered picture list`
      );
      assert.ok(
        remap.test(section),
        `${name} does not remap picture ids or does not drop ids naming nothing`
      );
      assert.match(
        section,
        /JOIN public\.playset_pictures named/i,
        `${name} does not check a picture belongs to this adventure`
      );
      assert.match(
        section,
        new RegExp(
          `REVOKE EXECUTE ON FUNCTION ${name.replace(".", "\\.")}\\(text, uuid\\) FROM PUBLIC, anon, authenticated`,
          "i"
        ),
        `${name} keeps its grants`
      );
    }
    assert.match(
      functionSection(sql, "private.copy_playset_places"),
      /map_background_picture_id[\s\S]*?SELECT private\.playset_copy_id\(new_world_id, 'picture', named\.id\)\s+FROM public\.playset_pictures named\s+WHERE named\.id = src\.map_background_picture_id\s+AND named\.playset_id = pid/i,
      "places do not remap their map background picture, or keep one naming nothing"
    );
  });
});
