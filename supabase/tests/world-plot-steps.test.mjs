import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// World plot steps (ticket #370, spec #250): an ordered,
// GM-only list per world. Only world GMs (owners and GMs of
// campaigns linked to the world) read or write a row, on every
// operation. Live updates ride the GM-only broadcast path
// (private.broadcast_gm_only_change), never postgres_changes:
// policies do not filter DELETEs there, so a player subscribing
// to the table would learn the id of every deleted step.
const plotStepsFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_world_plot_steps.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_world_plot_steps.sql migration (#370)"
  );
  return files[0];
};

const broadcastFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_world_plot_steps_broadcast.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_world_plot_steps_broadcast.sql migration (#370)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, plotStepsFile()), "utf8");
const broadcastText = () =>
  readFileSync(join(dir, broadcastFile()), "utf8");

describe("world plot steps migration (#370)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp", () => {
    assert.match(plotStepsFile(), /^\d{14}_world_plot_steps\.sql$/);
    const stamp = plotStepsFile().slice(0, 14);
    assert.ok(
      stamp > "20261227000000",
      `${plotStepsFile()} would run before an already-applied migration`
    );
  });

  it("creates the ordered GM-only steps table on its world", () => {
    const sql = text();
    assert.ok(
      /CREATE TABLE IF NOT EXISTS public\.world_plot_steps/i.test(sql),
      "no world_plot_steps table is created"
    );
    assert.ok(
      /world_id uuid NOT NULL REFERENCES public\.worlds \(id\) ON DELETE CASCADE/i.test(
        sql
      ),
      "plot steps do not belong to a world with cascade delete"
    );
    for (const column of [
      "title text NOT NULL",
      "summary text NOT NULL",
      "details text NOT NULL",
      "sort_order integer NOT NULL",
      "done boolean NOT NULL",
    ]) {
      assert.ok(sql.includes(column), `plot steps have no ${column} column`);
    }
    assert.ok(
      /CREATE INDEX IF NOT EXISTS world_plot_steps_by_world[\s\S]*?ON public\.world_plot_steps \(world_id, sort_order\)/i.test(
        sql
      ),
      "plot steps are not indexed by world and order"
    );
  });

  it("lets world GMs read and write, and nobody else anything", () => {
    const sql = text();
    for (const op of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      assert.ok(
        new RegExp(
          `FOR ${op}\\b[\\s\\S]*?private\\.is_world_gm\\(world_id\\)`,
          "i"
        ).test(sql),
        `${op} on plot steps does not require a world GM`
      );
    }
    assert.ok(
      !/TO\s+(anon|PUBLIC)\b/i.test(sql),
      "plot steps name the anon role or PUBLIC"
    );
    assert.ok(
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.world_plot_steps TO authenticated/i.test(
        sql
      ),
      "plot steps are not granted to authenticated callers"
    );
    assert.ok(
      /world_plot_steps_updated_at[\s\S]*?BEFORE UPDATE ON public\.world_plot_steps[\s\S]*?handle_world_updated_at/i.test(
        sql
      ),
      "plot steps have no updated_at trigger"
    );
  });

  it("streams plot steps only on the GM-only broadcast path, and leaves postgres_changes", () => {
    assert.match(
      broadcastFile(),
      /^\d{14}_world_plot_steps_broadcast\.sql$/
    );
    assert.ok(
      broadcastFile().slice(0, 14) > plotStepsFile().slice(0, 14),
      "the broadcast migration must run after the table exists"
    );
    const sql = broadcastText();
    assert.ok(
      /TG_TABLE_NAME = 'world_plot_steps'[\s\S]*?world_id[\s\S]*?family := 'world'/i.test(
        sql
      ),
      "broadcast_gm_only_change has no world_plot_steps branch"
    );
    assert.ok(
      /realtime_broadcast_world_plot_steps[\s\S]*?AFTER INSERT OR UPDATE OR DELETE ON public\.world_plot_steps[\s\S]*?private\.broadcast_gm_only_change/i.test(
        sql
      ),
      "plot steps have no GM-only broadcast trigger"
    );
    // The copied function must keep the tables it already served.
    for (const table of [
      "assistant_conversations",
      "assistant_messages",
      "assistant_outline_versions",
      "world_location_gm_details",
      "world_npc_gm_details",
    ]) {
      assert.ok(
        sql.includes(`'${table}'`),
        `broadcast_gm_only_change dropped its ${table} branch`
      );
    }
    // Plot steps broadcast only where campaign GMs may join, and
    // deletes go out as key-only messages on that topic.
    assert.ok(
      /'campaign-gm:' \|\| cid \|\| ':' \|\| family/.test(sql),
      "GM-only broadcasts do not publish on campaign-gm topics"
    );
    assert.ok(
      !/campaign-shared:/.test(sql),
      "GM-only broadcasts must never publish on a shared topic"
    );
    assert.ok(
      /broadcast_realtime_key_delete\(/.test(sql),
      "GM-only deletes do not send key-only messages"
    );
    assert.ok(
      /ALTER PUBLICATION supabase_realtime DROP TABLE public\.world_plot_steps/i.test(
        sql
      ),
      "plot steps stay in the realtime publication (postgres_changes)"
    );
    assert.ok(
      /ALTER TABLE public\.world_plot_steps REPLICA IDENTITY DEFAULT/i.test(
        sql
      ),
      "plot steps keep REPLICA IDENTITY FULL for postgres_changes"
    );
  });
});
