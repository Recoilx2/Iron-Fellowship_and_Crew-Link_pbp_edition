import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// World random tables (ticket #390, spec #250): the playset random
// table shape on a world table -- name, sharing flag, die size
// (null is the default d100, checked in the API module) and rows as
// a JSON array. World GMs read and write every row; a viewer in a
// linked campaign reads only shared rows. Live updates ride the
// shared-broadcast path, never postgres_changes.
const tablesFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_world_random_tables.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_world_random_tables.sql migration (#390)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, tablesFile()), "utf8");

// One policy's own CREATE POLICY statement, up to its terminating
// semicolon, so a predicate can never be matched across into a
// following policy.
const policyBody = (sql, name) => {
  const match = sql.match(
    new RegExp(`CREATE POLICY "${name}"[\\s\\S]*?;`, "i")
  );
  assert.ok(match, `no CREATE POLICY named ${name}`);
  return match[0];
};

describe("world random tables migration (#390)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp", () => {
    assert.match(tablesFile(), /^\d{14}_world_random_tables\.sql$/);
    const stamp = tablesFile().slice(0, 14);
    assert.ok(
      stamp > "20270103000000",
      `${tablesFile()} would run before an already-applied migration`
    );
  });

  it("creates world random tables with name, sharing flag, die size and JSON rows on their world", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE TABLE IF NOT EXISTS\s+public\.world_random_tables/i
    );
    assert.match(
      sql,
      /world_id\s+uuid\s+NOT NULL\s+REFERENCES\s+public\.worlds\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i
    );
    for (const column of ["name", "shared_with_players", "die_size", "rows"]) {
      assert.match(
        sql,
        new RegExp(`\\b${column}\\b`),
        `world_random_tables is missing ${column}`
      );
    }
    assert.match(sql, /\brows\s+jsonb\b/i, "rows are not stored as JSON");
    assert.match(
      sql,
      /world_random_tables_updated_at[\s\S]*?BEFORE UPDATE ON public\.world_random_tables[\s\S]*?handle_world_updated_at/i,
      "world random tables have no updated_at trigger"
    );
  });

  it("lets world GMs read and write every row, linked-campaign viewers only shared rows, and grants nothing to anon", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.world_random_tables\s+ENABLE ROW LEVEL SECURITY/i,
      "world_random_tables has no row-level security"
    );
    assert.match(
      sql,
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.world_random_tables TO authenticated/i,
      "world_random_tables is not granted to signed-in callers"
    );
    assert.ok(
      !/\bTO\s+(anon|PUBLIC)\b/i.test(sql),
      "world_random_tables names the anon role or PUBLIC"
    );
    const select = policyBody(sql, "world_random_tables_select_shared_or_gm");
    assert.match(select, /\bFOR SELECT\b/i);
    assert.match(
      select,
      /private\.is_world_gm\(world_id\)[\s\S]*?shared_with_players\s+AND\s+private\.is_world_viewer\(world_id\)/i,
      "the select policy does not admit world GMs and shared-row viewers"
    );
    for (const op of ["INSERT", "UPDATE", "DELETE"]) {
      const body = policyBody(sql, `world_random_tables_${op.toLowerCase()}_gm`);
      assert.match(
        body,
        new RegExp(`\\bFOR ${op}\\b`, "i"),
        `the ${op} policy is not a FOR ${op} policy`
      );
      assert.match(
        body,
        /private\.is_world_gm\(world_id\)/i,
        `${op} on world_random_tables does not require a world GM`
      );
    }
    // UPDATE must require a GM on both sides: existing rows and the
    // row as written.
    const update = policyBody(sql, "world_random_tables_update_gm");
    assert.equal(
      update.match(/private\.is_world_gm\(world_id\)/gi)?.length,
      2,
      "the update policy does not require a world GM in USING and WITH CHECK"
    );
  });

  it("refuses moving a random table to another world", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION\s+private\.reject_world_random_table_world_change\(\)[\s\S]*?OLD\.world_id IS DISTINCT FROM NEW\.world_id[\s\S]*?RAISE EXCEPTION 'a world random table cannot move to another world'/i,
      "the immutability function does not refuse a world_id change"
    );
    assert.match(
      sql,
      /CREATE TRIGGER\s+world_random_tables_world_immutable[\s\S]*?BEFORE UPDATE OF world_id ON public\.world_random_tables[\s\S]*?EXECUTE FUNCTION private\.reject_world_random_table_world_change\(\)/i,
      "no guard refuses moving a random table to another world"
    );
  });

  it("broadcasts shared rows to players and hidden rows only to GMs, dropping rows that stop being shared", () => {
    // Since #800 the trigger lives in the world broadcast registry
    // migration, registered with its family and rule as arguments;
    // this ticket's own file no longer carries a broadcast function.
    const registry = readFileSync(
      join(dir, "20270301010000_world_broadcast_registry.sql"),
      "utf8"
    );
    assert.ok(
      /\('world_random_tables', 'world_random_tables', 'players_see_revealed'\)/i.test(
        registry
      ),
      "world_random_tables is not in the broadcast registry"
    );
    assert.ok(
      /realtime_broadcast_world_random_tables[\s\S]*?AFTER INSERT OR UPDATE OR DELETE ON public\.world_random_tables[\s\S]*?private\.broadcast_world_change\('world_random_tables', 'players_see_revealed'\)/i.test(
        registry
      ),
      "world_random_tables have no registered broadcast trigger"
    );
    // Visibility on UPDATE is read from OLD too: a row that stops
    // being shared sends a key-only delete on the shared topic.
    assert.ok(
      /TG_OP = 'UPDATE' AND was_visible AND NOT is_visible[\s\S]*?broadcast_realtime_key_delete\(\s*'campaign-shared:' \|\| cid \|\| ':' \|\| family/i.test(
        registry
      ),
      "a table that stops being shared is not dropped live for players"
    );
    assert.ok(
      /broadcast_realtime_key_delete\(\s*'campaign-gm:' \|\| cid \|\| ':' \|\| family/i.test(
        registry
      ),
      "hidden deletes do not stay key-only on the GM topic"
    );
    // A removed member's listener re-fetches on this family too,
    // because the membership refresh reads the registry.
    assert.ok(
      /FROM\s+private\.world_broadcast_registry/i.test(registry),
      "the membership refresh does not read the world_random_tables family from the registry"
    );
  });
});
