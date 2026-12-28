import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Plot step reorders save all or nothing (#684, spec #264): one
// database function per table applies every new position in a single
// statement inside one transaction, so a failure partway leaves no
// step with a clashing position. The browser modules call these
// functions through RPC; the live tests prove the behaviour.
const reorderFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_plot_step_reorder_functions.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_plot_step_reorder_functions.sql migration (#684)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, reorderFile()), "utf8");

describe("plot step reorder functions migration (#684)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after both plot step tables", () => {
    assert.match(reorderFile(), /^\d{14}_plot_step_reorder_functions\.sql$/);
    const stamp = reorderFile().slice(0, 14);
    assert.ok(
      stamp > "20261228000000",
      `${reorderFile()} would run before the world plot steps table`
    );
    assert.ok(
      stamp > "20270105000000",
      `${reorderFile()} would run before the playset plot steps table`
    );
  });

  it("defines one reorder function per table, each applying every position in one statement", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.reorder_world_plot_steps\s*\(/i,
      "no world reorder function"
    );
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.reorder_playset_plot_steps\s*\(/i,
      "no playset reorder function"
    );
    // Each function validates the list names every step exactly once
    // before the single UPDATE, so a bad list moves nothing.
    assert.match(
      sql,
      /a reorder must name every plot step exactly once/i,
      "no validation refuses a list that does not name every step"
    );
    // The UPDATE ... FROM unnest(... WITH ORDINALITY) pattern applies
    // every new position in one statement.
    assert.match(
      sql,
      /UPDATE public\.world_plot_steps[\s\S]{0,400}FROM unnest\(p_ordered_ids\) WITH ORDINALITY/i,
      "the world reorder does not apply every position in one statement"
    );
    assert.match(
      sql,
      /UPDATE public\.playset_plot_steps[\s\S]{0,400}FROM unnest\(p_ordered_ids\) WITH ORDINALITY/i,
      "the playset reorder does not apply every position in one statement"
    );
  });

  it("accepts an empty list on an empty table in the follow-up migration (#988)", () => {
    // array_length('{}', 1) is NULL, so the first migration raised
    // on an empty list even when nothing stood to reorder; the
    // old browser code did nothing. The follow-up redefines both
    // functions counting with cardinality, which is 0 for '{}'.
    const files = readdirSync(dir).filter((f) =>
      f.endsWith("_plot_step_reorder_empty.sql")
    );
    assert.equal(
      files.length,
      1,
      "expected one *_plot_step_reorder_empty.sql migration (#988)"
    );
    assert.match(files[0], /^\d{14}_plot_step_reorder_empty\.sql$/);
    assert.ok(
      files[0].slice(0, 14) > reorderFile().slice(0, 14),
      `${files[0]} would run before the reorder functions it redefines`
    );
    const sql = readFileSync(join(dir, files[0]), "utf8");
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.reorder_world_plot_steps\s*\(/i,
      "the follow-up does not redefine the world reorder"
    );
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.reorder_playset_plot_steps\s*\(/i,
      "the follow-up does not redefine the playset reorder"
    );
    assert.equal(
      sql.match(/cardinality\(p_ordered_ids\)/gi)?.length,
      4,
      "both reorders must count the list with cardinality (length and distinct count, per function)"
    );
    assert.ok(
      !/array_length\s*\(\s*p_ordered_ids/i.test(sql),
      "the empty-list NULL trap is still counted with array_length"
    );
  });

  it("grants execute to signed-in callers only", () => {
    const sql = text();
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.reorder_world_plot_steps[\s\S]{0,100}FROM PUBLIC, anon/i,
      "signed-out callers are not revoked from the world reorder"
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.reorder_world_plot_steps[\s\S]{0,100}TO authenticated/i,
      "signed-in callers are not granted the world reorder"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.reorder_playset_plot_steps[\s\S]{0,100}FROM PUBLIC, anon/i,
      "signed-out callers are not revoked from the playset reorder"
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.reorder_playset_plot_steps[\s\S]{0,100}TO authenticated/i,
      "signed-in callers are not granted the playset reorder"
    );
  });
});
