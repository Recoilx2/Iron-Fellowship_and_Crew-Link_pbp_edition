import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Applying a location proposal that names an uploaded map image
// (#383, spec #250): the browser copies the image into
// playset-images under a client-generated location id first, then
// this recreation of apply_playset_proposal writes the location
// with that id, its map background file name and an empty map the
// hex preview draws the default grid over.
const applyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_proposal_apply_map_image.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_proposal_apply_map_image.sql"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, applyFile()), "utf8");

describe("playset proposal apply with a map image migration (#383)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the apply function it extends", () => {
    assert.match(
      applyFile(),
      /^\d{14}_playset_proposal_apply_map_image\.sql$/
    );
    const stamp = applyFile().slice(0, 14);
    for (const predecessor of [
      "20270116000000_playset_proposal_apply.sql",
      "20270117000000_playset_proposal_apply_tables.sql",
      "20261230000000_playset_locations.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${applyFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("still defines the one creator-only apply function returning the created item", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.apply_playset_proposal\(\s*p_proposal_message_id uuid,\s*p_item jsonb\s*\)\s*RETURNS TABLE \(item_id uuid, item_kind text\)/i
    );
    assert.match(sql, /SECURITY DEFINER/i);
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.apply_playset_proposal\(uuid, jsonb\) TO authenticated/i
    );
  });

  it("writes a location proposal's map background file name and an empty map under the client-generated id", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO public\.playset_locations\s*\(\s*id, playset_id, name, parent_location_id,\s*map, map_background_image_filename\s*\)/i,
      "the location insert does not carry the map background"
    );
    assert.match(
      sql,
      /mapBackgroundImageFilename/,
      "the apply function never reads the proposed map background"
    );
    assert.match(
      sql,
      /'\{\}'::jsonb/,
      "a mapped location is not written with an empty map for the hex preview"
    );
  });

  it("refuses a map background on a kind that has none, and a malformed client id, rather than writing either", () => {
    const sql = text();
    assert.match(
      sql,
      /only a location proposal has a map background/i,
      "a non-location map background is not refused"
    );
    assert.match(
      sql,
      /a location proposal id must be a location id/i,
      "a malformed client-generated id is not refused cleanly"
    );
  });

  it("is additive: no table or column drops, no data deletes", () => {
    const sql = text();
    assert.ok(!/DROP\s+(TABLE|COLUMN)/i.test(sql), "migration is not additive");
    assert.ok(!/DELETE\s+FROM|TRUNCATE/i.test(sql), "migration removes data");
  });
});
