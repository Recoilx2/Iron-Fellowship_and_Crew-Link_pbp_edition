import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// World broadcast registry (ticket #800, spec #708): every world
// table broadcasts through the argument form
// private.broadcast_world_change('<family>', '<rule>') and is listed
// in the private registry; the function itself never branches on
// the table name. A new world table registers one row and one
// trigger, with no change to the function.
const registryFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_world_broadcast_registry.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_world_broadcast_registry.sql migration (#800)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, registryFile()), "utf8");

// The registry rows, as [table, family, rule], the observable
// contract the data tickets for new world tables build on.
const registryRows = (sql) => {
  const block = sql.match(
    /INSERT INTO private\.world_broadcast_registry[\s\S]*?ON CONFLICT/i
  );
  assert.ok(block, "the registry is never populated");
  return [...block[0].matchAll(/\('([a-z_]+)', '([a-z_]+)', '([a-z_]+)'\)/g)].map(
    (m) => [m[1], m[2], m[3]]
  );
};

// Every trigger this migration creates, as
// [table, family, rule].
const triggerRows = (sql) =>
  [...sql.matchAll(
    /CREATE TRIGGER\s*\w+\s+AFTER INSERT OR UPDATE OR DELETE ON public\.(\w+)\s+FOR EACH ROW EXECUTE FUNCTION private\.broadcast_world_change\('([a-z_]+)', '([a-z_]+)'\)/gi
  )].map((m) => [m[1], m[2], m[3]]);

const functionBody = (sql, name) => {
  const start = sql.indexOf(`FUNCTION private.${name}`);
  assert.ok(start >= 0, `no ${name} definition`);
  const rest = sql.slice(start);
  const end = rest.indexOf("\n$$;");
  return end >= 0 ? rest.slice(0, end) : rest;
};

describe("world broadcast registry migration (#800)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on the agreed stamp", () => {
    assert.equal(registryFile(), "20270301010000_world_broadcast_registry.sql");
  });

  it("registers every world table that broadcasts today, with its family and rule", () => {
    const rows = registryRows(text());
    assert.deepEqual(
      [...rows].sort(),
      [
        ["world_location_gm_details", "world", "gm_only"],
        ["world_locations", "locations", "players_see_revealed"],
        ["world_lore", "lore", "players_see_revealed"],
        ["world_npc_gm_details", "world", "gm_only"],
        ["world_notes", "world", "players_see_revealed"],
        ["world_npcs", "npcs", "players_see_revealed"],
        ["world_plot_steps", "world", "gm_only"],
        ["world_random_tables", "world_random_tables", "players_see_revealed"],
        ["worlds", "world", "players_see_revealed"],
      ].sort()
    );
  });

  it("keeps the registry private with no grants", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE TABLE IF NOT EXISTS\s+private\.world_broadcast_registry\s*\(/i,
      "the registry is not a private table"
    );
    assert.match(
      sql,
      /rule\s+text\s+NOT NULL\s+CHECK\s*\(\s*rule\s+IN\s*\('players_see_revealed',\s*'gm_only'\)\s*\)/i,
      "the registry does not constrain the rule"
    );
    assert.ok(
      !/GRANT[^;]*world_broadcast_registry/i.test(sql),
      "the registry is granted to somebody"
    );
    assert.match(
      sql,
      /REVOKE ALL ON private\.world_broadcast_registry\s+FROM PUBLIC/i,
      "the registry is not revoked from PUBLIC"
    );
  });

  it("passes family and rule as trigger arguments for every registered table, and only those", () => {
    const sql = text();
    assert.deepEqual(
      [...triggerRows(sql)].sort(),
      [...registryRows(sql)].sort(),
      "a trigger and its registry row disagree on family or rule"
    );
  });

  it("takes family and rule as arguments and never branches on the table name", () => {
    const sql = text();
    const body = functionBody(sql, "broadcast_world_change()");
    assert.match(
      body,
      /SECURITY DEFINER\s+SET search_path = ''/i,
      "the broadcast function is not SECURITY DEFINER with an empty search_path"
    );
    // Trigger functions cannot declare arguments: the family and
    // rule arrive as trigger arguments, read from TG_ARGV.
    assert.ok(
      !/FUNCTION private\.broadcast_world_change\(family/i.test(sql),
      "the broadcast function declares trigger arguments it cannot have"
    );
    assert.match(body, /family text := TG_ARGV\[0\]/i, "the family is not TG_ARGV[0]");
    assert.match(body, /rule text := TG_ARGV\[1\]/i, "the rule is not TG_ARGV[1]");
    assert.match(
      body,
      /IF TG_NARGS <> 2 THEN[\s\S]*?23514/i,
      "a trigger without both arguments is not refused"
    );
    assert.ok(
      !/TG_TABLE_NAME\s*(=|IN|WHEN)/i.test(body),
      "the broadcast function still branches on the table name"
    );
    // The revealed rule reads the shared_with_players flag (or the
    // gm_only fallback) from whichever row arrived, and the world
    // from world_id or the row's own id: a test table with those
    // columns broadcasts as random tables do, untouched.
    assert.match(body, /'shared_with_players'/i);
    assert.match(body, /'gm_only'/i);
    assert.match(body, /'world_id'/i);
    // The worlds table itself has no world_id: its own id is the
    // world, as the coalesce fallback has always read it.
    assert.match(
      body,
      /COALESCE\(\s*\(to_jsonb\(NEW\) ->> 'world_id'\)::uuid,\s*\(to_jsonb\(NEW\) ->> 'id'\)::uuid\s*\)/i,
      "a worlds row does not resolve to its own id"
    );
    assert.match(
      body,
      /TG_OP = 'UPDATE' AND was_visible AND NOT is_visible[\s\S]*?broadcast_realtime_key_delete\(\s*'campaign-shared:' \|\| cid \|\| ':' \|\| family/i,
      "a row hidden again is not dropped live for players"
    );
    assert.match(
      body,
      /broadcast_realtime_key_delete\(\s*'campaign-gm:' \|\| cid \|\| ':' \|\| family/i,
      "hidden deletes are not key-only on the GM topic"
    );
  });

  it("never publishes a GM-only row on a shared topic", () => {
    const body = functionBody(text(), "broadcast_world_change()");
    const gmOnly = body.slice(body.indexOf("rule = 'gm_only'"));
    assert.ok(gmOnly.length > 0, "the gm_only rule branch is missing");
    assert.ok(
      !gmOnly.includes("campaign-shared:"),
      "the gm_only branch names a shared topic"
    );
    assert.match(
      gmOnly,
      /broadcast_realtime_key_delete\(\s*'campaign-gm:' \|\| cid \|\| ':' \|\| family/i,
      "GM-only deletes are not key-only on campaign-gm"
    );
    // GM-only rows resolve their world from their own columns:
    // world_id directly (plot steps), or through the parent row
    // a location_id / npc_id names (the GM-detail tables, which
    // have no id key of their own) -- and deletes are keyed by
    // that same column, as the old branches keyed them.
    assert.match(gmOnly, /row_data \? 'world_id'/i, "no direct world_id resolution");
    assert.match(
      gmOnly,
      /SELECT world_id INTO wid FROM public\.world_locations\s+WHERE id = \(row_data ->> 'location_id'\)::uuid/i,
      "location GM details do not resolve through their location"
    );
    assert.match(
      gmOnly,
      /SELECT world_id INTO wid FROM public\.world_npcs\s+WHERE id = \(row_data ->> 'npc_id'\)::uuid/i,
      "npc GM details do not resolve through their npc"
    );
    assert.match(
      gmOnly,
      /key_name := 'location_id';\s*key_value := row_data -> 'location_id'/i,
      "location GM detail deletes are not keyed by location_id"
    );
    assert.match(
      gmOnly,
      /key_name := 'npc_id';\s*key_value := row_data -> 'npc_id'/i,
      "npc GM detail deletes are not keyed by npc_id"
    );
    assert.match(
      gmOnly,
      /broadcast_realtime_key_delete\(\s*'campaign-gm:' \|\| cid \|\| ':' \|\| family, key_name, key_value/i,
      "GM-only deletes do not send the resolved key"
    );
  });

  it("reads the membership refresh families from the registry instead of naming world families", () => {
    const body = functionBody(text(), "broadcast_membership_refresh()");
    assert.match(
      body,
      /FROM\s+private\.world_broadcast_registry/i,
      "the membership refresh does not read the registry"
    );
    // The registry column is qualified: an unqualified family
    // would collide with a PL/pgSQL variable of that name.
    assert.match(
      body,
      /SELECT r\.family AS f FROM private\.world_broadcast_registry AS r/i,
      "the membership refresh reads the family column unqualified"
    );
    for (const family of ["world", "locations", "lore", "npcs", "world_random_tables"]) {
      assert.ok(
        !body.includes(`'${family}'`),
        `the membership refresh still names the ${family} family`
      );
    }
  });

  it("removes the world branches of the GM-only function", () => {
    const sql = text();
    // The world function keeps its no-argument declaration (the
    // only form a trigger function may take) and reads its two
    // trigger arguments instead of branching on the table name.
    const worldBody = functionBody(sql, "broadcast_world_change()");
    assert.ok(
      !/CASE TG_TABLE_NAME/i.test(worldBody),
      "the world function still cases on the table name"
    );
    const gmOnly = functionBody(sql, "broadcast_gm_only_change()");
    for (const table of [
      "world_location_gm_details",
      "world_npc_gm_details",
      "world_plot_steps",
    ]) {
      assert.ok(
        !gmOnly.includes(`'${table}'`),
        `broadcast_gm_only_change still branches on ${table}`
      );
    }
    // The assistant tables it still serves keep their branches.
    for (const table of [
      "assistant_conversations",
      "assistant_messages",
      "assistant_outline_versions",
      "assistant_proposals",
    ]) {
      assert.ok(
        gmOnly.includes(`'${table}'`),
        `broadcast_gm_only_change dropped its ${table} branch`
      );
    }
  });
});
