import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Starting a campaign from a playset copies its content filter onto
// the campaign (#488, spec #250): the playset's preset id and rule
// lines (#375) land on the new campaign's content_filter (#374), so
// the started campaign hides from its pickers what the playset hid.
// The copy function is replaced whole in a new migration, copied
// from 20270111000000_playset_start_copies_image_filenames.sql
// (#373), with the playset row's filter read alongside its name and
// introduction and written onto the campaign the copy creates. The
// live DB tests prove the filter lands and the playset's is left
// unchanged; this static test keeps the migration (and so the
// behaviour) inside the verified suite.
const copyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_start_copies_content_filter.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_start_copies_content_filter.sql migration (#488)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, copyFile()), "utf8");

// The latest start definition (#799, replaced in place since):
// the filter carry stays in the start function of the newest
// migration defining it, CREATE OR REPLACE spellings included
// (#811, #812).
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

describe("playset start copies content filter migration (#488)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the previous copy function and the playset filter column", () => {
    assert.match(
      copyFile(),
      /^\d{14}_playset_start_copies_content_filter\.sql$/
    );
    const stamp = copyFile().slice(0, 14);
    assert.ok(
      stamp > "20270111000000",
      `${copyFile()} would run before the copy function it replaces`
    );
    assert.ok(
      stamp > "20270113000000",
      `${copyFile()} would run before the playsets.content_filter column it reads`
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

  it("reads the playset's content filter with its name and introduction, and writes it onto the new campaign", () => {
    const sql = text();
    assert.match(
      sql,
      /playset_content_filter\s+jsonb/i,
      "the copy function declares no variable for the playset's filter"
    );
    assert.match(
      sql,
      /SELECT p\.name, p\.introduction, p\.content_filter\s+INTO playset_name, playset_introduction, playset_content_filter\s+FROM public\.playsets p\s+WHERE p\.id = pid/i,
      "the copy does not read the playset's content_filter with its name and introduction"
    );
    assert.match(
      sql,
      /UPDATE public\.campaigns c\s+SET world_id = new_world_id,\s+content_filter = playset_content_filter\s+WHERE c\.id = new_campaign_id/i,
      "the copy does not write the playset's filter onto the new campaign"
    );
  });

  it("still reads and writes the filter in the latest dispatching start function (#799, #812)", () => {
    const sql = latestStartText();
    assert.match(
      sql,
      /SELECT p\.introduction, p\.content_filter, p\.use_setting_truths\s+INTO playset_introduction, playset_content_filter, playset_use_setting_truths\s+FROM public\.playsets p\s+WHERE p\.id = pid/i,
      "the latest start does not read the playset's content_filter"
    );
    assert.match(
      sql,
      /UPDATE public\.campaigns c\s+SET world_id = new_world_id,\s+content_filter = playset_content_filter\s+WHERE c\.id = new_campaign_id/i,
      "the latest start does not write the playset's filter onto the new campaign"
    );
  });
});
