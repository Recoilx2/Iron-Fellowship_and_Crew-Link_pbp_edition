import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Starting from a playset lets the starting GM read its images until
// the copy is done (#486, spec #250): the database half of copying a
// playset's images. The start_campaign_from_playset function is
// replaced whole in a new migration, copied from
// 20270109000000_start_from_playset_random_tables_plot_steps.sql
// (#372), recording a playset start and returning the start's id plus
// every image paired with its world target path. A storage read
// policy lets the starting GM read the playset's objects while the
// start is unfinished, and a completion function only the start's GM
// may call ends that grant. The live DB tests prove the grant end to
// end; this static test keeps the migration (and so the behaviour)
// inside the verified suite, so deleting or gutting it fails here.
const copyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_start_image_copy.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_start_image_copy.sql migration (#486)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, copyFile()), "utf8");

// The latest start definition (#799, replaced in place since):
// the start record and image pairs stay in the dispatching start
// function, CREATE OR REPLACE spellings included (#811, #812).
const latestStartText = () => {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .filter((f) =>
      /CREATE (?:OR REPLACE )?FUNCTION public\.start_campaign_from_playset/.test(
        readFileSync(join(dir, f), "utf8")
      )
    );
  assert.ok(files.length > 0, "no migration defines start_campaign_from_playset");
  return readFileSync(join(dir, files[files.length - 1]), "utf8");
};

describe("playset start image copy migration (#486)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the previous copy function", () => {
    assert.match(copyFile(), /^\d{14}_playset_start_image_copy\.sql$/);
    const stamp = copyFile().slice(0, 14);
    assert.ok(
      stamp > "20270109000000",
      `${copyFile()} would run before the copy function it replaces`
    );
  });

  it("records starts with the playset, campaign, world, starting GM and an empty completion time, readable only by that GM", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE TABLE IF NOT EXISTS public\.playset_starts\s*\(([\s\S]*?)\)\s*;/i,
      "no playset_starts table is created"
    );
    const table =
      /CREATE TABLE IF NOT EXISTS public\.playset_starts\s*\(([\s\S]*?)\)\s*;/i.exec(
        sql
      )[1];
    for (const column of [
      "playset_id",
      "campaign_id",
      "world_id",
      "starting_gm_id",
      "copy_completed_at",
    ]) {
      assert.match(
        table,
        new RegExp(`\\b${column}\\b`),
        `playset_starts does not carry ${column}`
      );
    }
    assert.match(
      table,
      /copy_completed_at\s+timestamptz\s+NULL/i,
      "the copy-completed time is not nullable, so a start cannot begin unfinished"
    );
    assert.match(
      sql,
      /ALTER TABLE public\.playset_starts ENABLE ROW LEVEL SECURITY/i,
      "playset_starts has no row-level security"
    );
    assert.match(
      sql,
      /CREATE POLICY "playset_starts_select_own" ON public\.playset_starts\s+FOR SELECT TO authenticated USING \(starting_gm_id = \(select auth\.uid\(\)\)\)/i,
      "only the starting GM does not read their own starts"
    );
    assert.match(
      sql,
      /GRANT SELECT ON public\.playset_starts TO authenticated/i,
      "signed-in users are not granted reading their own starts"
    );
    assert.ok(
      !/GRANT\s+[^;]*INSERT[^;]*ON public\.playset_starts/i.test(sql),
      "signed-in users are granted inserting starts directly"
    );
    assert.ok(
      !/GRANT\s+[^;]*UPDATE[^;]*ON public\.playset_starts/i.test(sql),
      "signed-in users are granted updating starts directly"
    );
  });

  it("replaces the copy function whole with the start's id and image pairs returned, as a signed-in-only security definer", () => {
    const sql = text();
    assert.match(
      sql,
      /DROP FUNCTION IF EXISTS public\.start_campaign_from_playset\(text, text, text, text\)/i,
      "the old copy function is not dropped before its return shape changes"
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
    assert.match(
      sql,
      /INSERT INTO public\.playset_starts \(playset_id, campaign_id, world_id, starting_gm_id\)\s+VALUES \(pid, new_campaign_id, new_world_id, caller\)/i,
      "the copy does not record the start with the playset, new campaign, new world and caller"
    );
  });

  it("pairs every location image (map backgrounds included), NPC image and lore image with its target under the copied item", () => {
    const sql = text();
    for (const [table, kind] of [
      ["playset_locations", "location"],
      ["playset_npcs", "npc"],
      ["playset_lore", "lore"],
    ]) {
      assert.match(
        sql,
        new RegExp(
          `FROM public\\.${table} src,[\\s\\S]*?unnest\\(src\\.image_filenames\\)[\\s\\S]*?WHERE src\\.playset_id = pid`,
          "i"
        ),
        `${table} images are not read for the pairs`
      );
      assert.match(
        sql,
        new RegExp(
          `private\\.playset_copy_id\\(new_world_id, '${kind}', src\\.id\\)`,
          "i"
        ),
        `${table} targets do not name the copied item`
      );
    }
    assert.match(
      sql,
      /src\.map_background_image_filename IS NOT NULL/i,
      "map backgrounds are not included in the pairs"
    );
    assert.match(
      sql,
      /'sourcePath', pid \|\| '\/' \|\| src\.id::text \|\| '\/' \|\| filename/i,
      "source paths do not name the playset item's folder"
    );
    assert.match(
      sql,
      /'targetPath', new_world_id::text \|\| '\/'/i,
      "target paths do not name the new world's folders"
    );
  });

  it("lets a starting GM read a playset's objects only while their start is unfinished", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION private\.has_incomplete_playset_start\(pid text\)[\s\S]*?s\.starting_gm_id = \(select auth\.uid\(\)\)[\s\S]*?s\.copy_completed_at IS NULL/i,
      "the unfinished-start check does not scope to the caller with no completion yet"
    );
    assert.match(
      sql,
      /CREATE POLICY "playset_images_select_starter" ON storage\.objects\s+FOR SELECT TO authenticated USING \(\s*bucket_id = 'playset-images'\s+AND private\.has_incomplete_playset_start\(private\.playset_image_playset\(name\)\)\s*\)/i,
      "starting GMs are not granted reading playset-images while unfinished"
    );
    // The storage policy evaluates as the signed-in caller, so the
    // check must stay executable by them: like every other private
    // policy helper it keeps the default execute rights, with no
    // explicit revoke (permission denied for the function) and no
    // explicit grant to an app role (refused by the
    // chat-storage-privileges guard).
    assert.ok(
      !/REVOKE EXECUTE ON FUNCTION private\.has_incomplete_playset_start/i.test(
        sql
      ),
      "the unfinished-start check is revoked, so the storage policy fails every read"
    );
    assert.ok(
      !/GRANT EXECUTE ON FUNCTION private\.has_incomplete_playset_start/i.test(
        sql
      ),
      "the unfinished-start check is explicitly granted to an app role"
    );
  });

  it("records completion only for the start's own GM, idempotently", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.complete_playset_image_copy\(start_id uuid\)[\s\S]*?RETURNS void[\s\S]*?SECURITY DEFINER\s+SET search_path = ''/i,
      "the completion function is not a pinned-path security definer"
    );
    assert.match(
      sql,
      /SELECT s\.starting_gm_id INTO starter\s+FROM public\.playset_starts s\s+WHERE s\.id = start_id/i,
      "the completion function does not read the start's GM"
    );
    assert.match(
      sql,
      /IF starter IS DISTINCT FROM caller THEN/i,
      "another user is not refused recording someone else's start complete"
    );
    assert.match(
      sql,
      /SET copy_completed_at = COALESCE\(s\.copy_completed_at, now\(\)\)/i,
      "recording completion twice does not leave the first time standing"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.complete_playset_image_copy\(uuid\) FROM PUBLIC, anon/i,
      "signed-out callers are not revoked from the completion function"
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.complete_playset_image_copy\(uuid\) TO authenticated/i,
      "signed-in callers are not granted the completion function"
    );
  });

  it("still records the start and pairs every image in the latest dispatching start function (#799)", () => {
    const sql = latestStartText();
    assert.match(
      sql,
      /INSERT INTO public\.playset_starts \(playset_id, campaign_id, world_id, starting_gm_id\)\s+VALUES \(pid, new_campaign_id, new_world_id, caller\)/i,
      "the latest start does not record the start with the playset, new campaign, new world and caller"
    );
    for (const [table, kind] of [
      ["playset_locations", "location"],
      ["playset_npcs", "npc"],
      ["playset_lore", "lore"],
    ]) {
      assert.match(
        sql,
        new RegExp(
          `FROM public\\.${table} src,[\\s\\S]*?unnest\\(src\\.image_filenames\\)[\\s\\S]*?WHERE src\\.playset_id = pid`,
          "i"
        ),
        `the latest start does not read ${table} images for the pairs`
      );
      assert.match(
        sql,
        new RegExp(`private\\.playset_copy_id\\(new_world_id, '${kind}', src\\.id\\)`, "i"),
        `the latest start's ${table} targets do not name the copied item`
      );
    }
    assert.match(sql, /src\.map_background_image_filename IS NOT NULL/i, "the latest start drops map backgrounds from the pairs");
  });
});
