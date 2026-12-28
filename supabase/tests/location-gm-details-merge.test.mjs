import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Location GM details merge in the database (#988, formerly the
// client read-merge-upsert of #700): one upsert statement merges a
// partial save over the stored row, so two GMs saving different
// fields at the same moment keep both edits. The live tests prove
// the behaviour; this file pins the statement's shape.
const mergeFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_location_gm_details_merge.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_location_gm_details_merge.sql migration (#988)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, mergeFile()), "utf8");

describe("location GM details merge migration (#988)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the worlds table", () => {
    assert.match(mergeFile(), /^\d{14}_location_gm_details_merge\.sql$/);
    const stamp = mergeFile().slice(0, 14);
    assert.ok(
      stamp > "20261112136000",
      `${mergeFile()} would run before the world_location_gm_details table`
    );
  });

  it("merges a partial save over the stored row in one upsert statement", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.update_world_location_gm_details\s*\(/i,
      "no GM-details merge function"
    );
    assert.match(
      sql,
      /INSERT INTO public\.world_location_gm_details[\s\S]{0,600}ON CONFLICT\s*\(\s*location_id\s*\)\s*DO UPDATE/i,
      "the save is not one upsert statement"
    );
    // An unmentioned field keeps its stored value; a mentioned one
    // wins, and fields merge key by key over the stored jsonb.
    assert.match(
      sql,
      /COALESCE\(\s*p_descriptor\s*,\s*public\.world_location_gm_details\.descriptor\s*\)/i,
      "an unmentioned descriptor does not keep the stored one"
    );
    assert.match(
      sql,
      /COALESCE\(\s*public\.world_location_gm_details\.fields\s*,\s*'\{\}'::jsonb\s*\)\s*\|\|\s*p_fields/i,
      "fields do not merge over the stored fields"
    );
  });

  it("runs as the signed-in caller, so GM-only row rules still decide", () => {
    const sql = text();
    assert.ok(
      !/SECURITY DEFINER/i.test(sql),
      "the merge must not bypass the GM-only row rules"
    );
    assert.match(sql, /SET search_path = ''/i, "search path is not pinned");
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.update_world_location_gm_details[\s\S]{0,200}FROM PUBLIC, anon/i,
      "signed-out callers are not revoked from the merge"
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.update_world_location_gm_details[\s\S]{0,200}TO authenticated/i,
      "signed-in callers are not granted the merge"
    );
  });
});
