import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Playset plot steps (#367, spec #250): an ordered list of steps per
// playset -- title, summary, GM-only details, story order and a done
// flag. Everything is creator-only (decision #358).
const stepsFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_plot_steps.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_plot_steps.sql migration (#367)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, stepsFile()), "utf8");

describe("playset plot steps migration (#367)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(stepsFile(), /^\d{14}_playset_plot_steps\.sql$/);
  });

  it("sorts after the world random tables migration", () => {
    const stamp = stepsFile().slice(0, 14);
    assert.ok(
      stamp > "20270104000000",
      `${stepsFile()} would run before an already-applied migration`
    );
  });

  it("creates playset plot steps with title, summary, details, order and done flag", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE TABLE IF NOT EXISTS\s+public\.playset_plot_steps/i
    );
    assert.match(
      sql,
      /playset_id\s+text\s+NOT NULL\s+REFERENCES\s+public\.playsets\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i
    );
    for (const column of ["title", "summary", "details", "sort_order", "done"]) {
      assert.match(
        sql,
        new RegExp(`\\b${column}\\b`),
        `playset_plot_steps is missing ${column}`
      );
    }
    assert.match(
      sql,
      /\bsort_order\s+integer\s+NOT NULL\s+DEFAULT 0/i,
      "sort_order is not an integer defaulting to 0"
    );
    assert.match(
      sql,
      /\bdone\s+boolean\s+NOT NULL\s+DEFAULT false/i,
      "done is not a boolean defaulting to false"
    );
  });

  it("refuses moving a plot step to another playset", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE TRIGGER\s+playset_plot_steps_playset_immutable/i,
      "no guard refuses moving a plot step to another playset"
    );
  });

  it("makes the new table creator-only and grants nothing to anon", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.playset_plot_steps\s+ENABLE ROW LEVEL SECURITY/i,
      "playset_plot_steps has no row-level security"
    );
    assert.match(
      sql,
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.playset_plot_steps TO authenticated/i,
      "playset_plot_steps is not granted to signed-in callers"
    );
    assert.match(
      sql,
      /is_playset_creator/,
      "policies do not gate on the playset's creator"
    );
    assert.ok(!/\bTO\s+anon\b/i.test(sql), "signed-out callers are granted access");
  });
});
