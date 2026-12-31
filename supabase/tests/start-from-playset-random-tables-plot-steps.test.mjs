import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Starting a campaign from a playset also copies its random tables
// and plot steps (#372, spec #250): the whole
// start_campaign_from_playset function is replaced in a new
// migration, copied from 20270107000000_start_campaign_from_playset.sql
// with two inserts added. Random tables keep their name, sharing
// flag, die size and ordered rows; plot steps keep their story
// order, summaries and GM-only details, with every done flag
// cleared. The live DB and Playwright tests prove the copy end to
// end; this static test keeps the migration (and so the behaviour)
// inside the verified suite, so deleting or gutting it fails here.
const copyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_start_from_playset_random_tables_plot_steps.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_start_from_playset_random_tables_plot_steps.sql migration (#372)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, copyFile()), "utf8");

// The latest start definition (#799): the tables and plot-steps
// carries now live in their per-kind copy functions. The plain
// CREATE FUNCTION spelling is deliberate: migrations after #799
// replace the dispatching function in place (CREATE OR REPLACE,
// #811, #812) and carry no per-kind bodies, so #799 stays the
// latest definition of those functions (#812 review).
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

describe("start from playset copies random tables and plot steps migration (#372)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the previous copy function", () => {
    assert.match(
      copyFile(),
      /^\d{14}_start_from_playset_random_tables_plot_steps\.sql$/
    );
    const stamp = copyFile().slice(0, 14);
    assert.ok(
      stamp > "20270107000000",
      `${copyFile()} would run before the copy function it replaces`
    );
    assert.ok(
      stamp > "20270108000000",
      `${copyFile()} would run before (or clash with) 20270108000000_playset_copy_id_sha256.sql (#649)`
    );
  });

  it("reuses the SHA-256 copy-id helper as landed, never redefining it with a weaker hash", () => {
    const sql = text();
    assert.ok(
      !/CREATE OR REPLACE FUNCTION private\.playset_copy_id/i.test(sql),
      "this migration redefines private.playset_copy_id instead of reusing the SHA-256 helper (#649)"
    );
    assert.ok(
      !/\bmd5\b|\bsha1\b/i.test(sql),
      "this migration uses a forbidden hash for copy ids"
    );
  });

  it("replaces start_campaign_from_playset whole, as a signed-in-only security definer", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.start_campaign_from_playset\s*\(/i,
      "start_campaign_from_playset is not replaced whole"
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

  it("copies the playset's random tables with sharing flags, die sizes and rows kept", () => {
    const sql = text();
    const insert =
      /INSERT INTO public\.world_random_tables\s*\(([^)]*)\)[\s\S]*?FROM public\.playset_random_tables src[\s\S]*?WHERE src\.playset_id = pid/i.exec(
        sql
      );
    assert.ok(insert, "no copy from playset_random_tables into world_random_tables");
    for (const column of ["name", "shared_with_players", "die_size", "rows"]) {
      assert.match(
        insert[1],
        new RegExp(`\\b${column}\\b`),
        `copied random tables do not keep ${column}`
      );
    }
    assert.match(
      insert[0],
      /src\.name,\s*src\.shared_with_players,\s*src\.die_size,\s*src\.rows/i,
      "copied random tables do not take the name, sharing flag, die size and rows from the playset row"
    );
    assert.match(
      insert[0],
      /private\.playset_copy_id\(new_world_id, 'random_table', src\.id\)/i,
      "copied random tables do not get fresh ids derived from the new world"
    );
  });

  it("copies the playset's plot steps in order with GM-only details kept and done flags cleared", () => {
    const sql = text();
    const insert =
      /INSERT INTO public\.world_plot_steps\s*\(([^)]*)\)[\s\S]*?FROM public\.playset_plot_steps src[\s\S]*?WHERE src\.playset_id = pid/i.exec(
        sql
      );
    assert.ok(insert, "no copy from playset_plot_steps into world_plot_steps");
    for (const column of ["title", "summary", "details", "sort_order", "done"]) {
      assert.match(
        insert[1],
        new RegExp(`\\b${column}\\b`),
        `copied plot steps do not keep ${column}`
      );
    }
    assert.match(
      insert[0],
      /src\.title, src\.summary, src\.details,\s*src\.sort_order, false/i,
      "copied plot steps do not take title, summary, details and sort_order from the playset row with done cleared"
    );
    assert.match(
      insert[0],
      /private\.playset_copy_id\(new_world_id, 'plot_step', src\.id\)/i,
      "copied plot steps do not get fresh ids derived from the new world"
    );
  });

  it("still copies random tables and undone plot steps in the latest per-kind copy functions (#799)", () => {
    const sql = latestStartText();
    assert.match(sql, /CREATE FUNCTION private\.copy_playset_random_tables\(pid text, new_world_id uuid\)/i, "the latest definition has no random-tables copy function");
    assert.match(sql, /CREATE FUNCTION private\.copy_playset_plot_steps\(pid text, new_world_id uuid\)/i, "the latest definition has no plot-steps copy function");
    assert.match(sql, /INSERT INTO public\.world_random_tables[\s\S]*?src\.shared_with_players,\s*src\.die_size,\s*src\.rows[\s\S]*?FROM public\.playset_random_tables src\s+WHERE src\.playset_id = pid/i, "the latest random-tables copy drops sharing, die size or rows");
    assert.match(sql, /INSERT INTO public\.world_plot_steps[\s\S]*?src\.sort_order, false/i, "the latest plot-steps copy does not clear done flags");
    assert.ok(!/\bmd5\b|\bsha1\b/i.test(sql), "the latest definition uses a forbidden hash for copy ids");
  });
});
