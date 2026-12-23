import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Extending the playset proposal apply to random tables, plot steps
// and introductions (#380, part of spec #250; decision #397): the
// migration after #379's apply recreates `apply_playset_proposal`
// so the same one call also writes a random table, appends a plot
// step last, or replaces the playset's introduction, marking the
// proposal applied in the same transaction. The NPC, location and
// lore writing stays as #379 left it.
const applyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_proposal_apply_tables.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_proposal_apply_tables.sql"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, applyFile()), "utf8");

describe("playset proposal apply for tables, plot steps and introductions migration (#380)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the apply and tables it builds on", () => {
    assert.match(applyFile(), /^\d{14}_playset_proposal_apply_tables\.sql$/);
    const stamp = applyFile().slice(0, 14);
    for (const predecessor of [
      // #379's apply function this migration extends.
      "20270116000000_playset_proposal_apply.sql",
      // The tables the extended function writes.
      "20270103000000_playset_random_tables.sql",
      "20270105000000_playset_plot_steps.sql",
      "20261225000000_playsets.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${applyFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("extends apply_playset_proposal to the three kinds, still executable only by signed-in users", () => {
    const sql = text();
    assert.match(
      sql,
      /only an npc, location, lore, random-table, plot-step or introduction proposal can be applied/i
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.apply_playset_proposal\(uuid, jsonb\) TO authenticated/i
    );
    assert.match(
      sql,
      /'random-table'|'plot-step'|'introduction'/i
    );
  });

  it("writes a random table, appends a plot step last, replaces the introduction, and marks the proposal applied", () => {
    const sql = text();
    assert.match(sql, /INSERT INTO public\.playset_random_tables/i);
    assert.match(
      sql,
      /INSERT INTO public\.playset_plot_steps[\s\S]*?coalesce\(max\(sort_order\),\s*-1\)\s*\+\s*1/i,
      "a plot step is not written after the existing steps"
    );
    // The new order is taken under the playset row's lock, so two
    // plot-step proposals applied at once cannot read the same
    // maximum and land on the same order.
    assert.match(
      sql,
      /PERFORM id FROM public\.playsets WHERE id = v_playset_id FOR UPDATE;[\s\S]*?INSERT INTO public\.playset_plot_steps/i,
      "a plot step's order is not taken under the playset row lock"
    );
    assert.match(
      sql,
      /UPDATE public\.playsets\s+SET introduction =/i,
      "an introduction proposal does not replace the playset introduction"
    );
    assert.match(
      sql,
      /UPDATE public\.builder_messages\s+SET proposal_state = 'applied'/i,
      "the apply function does not mark the proposal applied"
    );
  });

  it("refuses shapes the three kinds cannot carry, rather than coercing them", () => {
    const sql = text();
    assert.match(sql, /must have a title/i);
    assert.match(sql, /must have introduction text/i);
    assert.match(sql, /rows must be/i);
  });

  it("is additive: no table or column drops, no data deletes", () => {
    const sql = text();
    assert.ok(!/DROP\s+(TABLE|COLUMN)/i.test(sql), "migration is not additive");
    assert.ok(!/DELETE\s+FROM|TRUNCATE/i.test(sql), "migration removes data");
  });
});
