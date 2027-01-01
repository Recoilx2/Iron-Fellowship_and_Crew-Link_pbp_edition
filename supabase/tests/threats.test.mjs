import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Threats (#817, spec #708): playset_threats and world_threats carry a
// name, a rank (dangerous by default), menace ticks (0 to 40: ten
// boxes of four), what players see (Markdown), an ordered list of
// picture ids, the hidden flag (shared_with_players, false by default)
// and an order; world threats add a status (active by default,
// defeated or goal achieved). Each threat has one GM-details row
// (goal, what happens when the track fills, notes), mirroring NPCs'
// GM details. Adventure rows are the creator's alone; world threats
// are GMs' to read and write with campaign members reading only
// revealed rows, and world GM details are GMs only. The copy at start
// runs at step position 70 with the deterministic copy id (kind
// 'threat'), keeping menace and rank, starting active and remapping
// pictures (dropping ones naming nothing in the adventure), and both
// world tables broadcast through the registry: revealed rows to
// players and every row to GMs, GM details to GMs only.
const threatsFile = () => {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith("_threats.sql"))
    // The apply's handouts and threats step (#869) is named
    // `20270301200000_apply_handouts_threats.sql` and so ends with
    // `_threats.sql` too. This test reads #817's own table migration,
    // which its first assertion pins by its full name.
    .filter((f) => f !== "20270301200000_apply_handouts_threats.sql");
  assert.equal(files.length, 1, "expected one *_threats.sql migration (#817)");
  return files[0];
};

const text = () => readFileSync(join(dir, threatsFile()), "utf8");

// The slice of the migration defining one table, from its CREATE TABLE
// line up to the next CREATE TABLE (or end of file).
const tableSection = (sql, table) => {
  const marker = `CREATE TABLE IF NOT EXISTS public.${table}`;
  const start = sql.indexOf(marker);
  assert.ok(start >= 0, `${table} is not created`);
  const rest = sql.slice(start + marker.length);
  const next = rest.search(/CREATE TABLE IF NOT EXISTS (?:public|private)\./);
  return next >= 0 ? rest.slice(0, next) : rest;
};

// The slice defining one function, from its CREATE (OR REPLACE)
// FUNCTION line to the next CREATE FUNCTION (or end of file).
const functionSection = (sql, qualifiedName) => {
  const plain = sql.indexOf(`CREATE FUNCTION ${qualifiedName}`);
  const replaced = sql.indexOf(`CREATE OR REPLACE FUNCTION ${qualifiedName}`);
  const start = plain >= 0 ? plain : replaced;
  assert.ok(start >= 0, `${qualifiedName} is not defined`);
  const marker =
    plain >= 0
      ? `CREATE FUNCTION ${qualifiedName}`
      : `CREATE OR REPLACE FUNCTION ${qualifiedName}`;
  const rest = sql.slice(start + marker.length);
  const next = rest.search(/CREATE (?:OR REPLACE )?FUNCTION (?:public|private)\./);
  return next >= 0 ? rest.slice(0, next) : rest;
};

const RANKS = ["troublesome", "dangerous", "formidable", "extreme", "epic"];

describe("threats migration (#817)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on the agreed stamp, after the picture records it remaps", () => {
    assert.equal(threatsFile(), "20270301100000_threats.sql");
    const stamp = threatsFile().slice(0, 14);
    assert.ok(stamp > "20270301060000", `${threatsFile()} would run before the picture records migration it extends`);
  });

  it("creates both threat tables with the threat columns, defaults (dangerous, 0 ticks, hidden) and the rank and menace fences", () => {
    const sql = text();
    for (const [table, parent] of [
      ["playset_threats", "playset_id"],
      ["world_threats", "world_id"],
    ]) {
      const section = tableSection(sql, table);
      for (const column of [
        "name text NOT NULL",
        "rank text NOT NULL DEFAULT 'dangerous'",
        "menace_ticks integer NOT NULL DEFAULT 0",
        "description text NOT NULL",
        "picture_ids uuid[] NOT NULL",
        "shared_with_players boolean NOT NULL DEFAULT false",
        "sort_order integer NOT NULL DEFAULT 0",
        "created_at timestamptz NOT NULL DEFAULT now()",
        "updated_at timestamptz NOT NULL DEFAULT now()",
      ]) {
        assert.ok(
          section.includes(column),
          `${table} is missing column shape: ${column}`
        );
      }
      assert.match(
        section,
        new RegExp(`${parent}\\s`),
        `${table} does not carry its parent link ${parent}`
      );
      for (const rank of RANKS) {
        assert.ok(
          section.includes(`'${rank}'`),
          `${table} does not allow rank ${rank}`
        );
      }
      assert.match(
        section,
        /menace_ticks\s*>=\s*0\s+AND\s+menace_ticks\s*<=\s*40/i,
        `${table} does not fence menace ticks to 0..40`
      );
      assert.match(
        section,
        new RegExp(`CREATE INDEX IF NOT EXISTS ${table}_by_(?:playset|world)`),
        `${table} has no parent index`
      );
    }
    assert.match(
      tableSection(sql, "playset_threats"),
      /REFERENCES public\.playsets \(id\) ON DELETE CASCADE/i,
      "playset threats do not hang off their playset"
    );
    assert.match(
      tableSection(sql, "world_threats"),
      /REFERENCES public\.worlds \(id\) ON DELETE CASCADE/i,
      "world threats do not hang off their world"
    );
    // Only the world side carries a play status.
    assert.ok(
      !/\bstatus\b/.test(tableSection(sql, "playset_threats")),
      "playset_threats carries a world status"
    );
    const world = tableSection(sql, "world_threats");
    assert.match(
      world,
      /status text NOT NULL DEFAULT 'active'/i,
      "world threats do not default to active"
    );
    for (const status of ["active", "defeated", "goal_achieved"]) {
      assert.ok(
        world.includes(`'${status}'`),
        `world_threats does not allow status ${status}`
      );
    }
  });

  it("creates one GM-details row per threat on both sides, mirroring NPC GM details", () => {
    const sql = text();
    for (const table of [
      "playset_threat_gm_details",
      "world_threat_gm_details",
    ]) {
      const section = tableSection(sql, table);
      assert.match(
        section,
        /threat_id uuid PRIMARY KEY REFERENCES public\.\w+ \(id\) ON DELETE CASCADE/i,
        `${table} is not one row per threat, cascading with it`
      );
      for (const column of ["goal text NULL", "when_full text NULL", "notes text NULL"]) {
        assert.ok(
          section.includes(column),
          `${table} is missing GM-details column: ${column}`
        );
      }
    }
    assert.match(
      tableSection(sql, "playset_threat_gm_details"),
      /REFERENCES public\.playset_threats \(id\) ON DELETE CASCADE/i,
      "playset GM details do not hang off playset threats"
    );
    assert.match(
      tableSection(sql, "world_threat_gm_details"),
      /REFERENCES public\.world_threats \(id\) ON DELETE CASCADE/i,
      "world GM details do not hang off world threats"
    );
  });

  it("lets only an adventure's creator read and write its threats and their GM details", () => {
    const sql = text();
    for (const operation of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      assert.match(
        sql,
        new RegExp(
          `CREATE POLICY "playset_threats_${operation.toLowerCase()}_creator" ON public\\.playset_threats\\s+FOR ${operation} TO authenticated[\\s\\S]*?private\\.is_playset_creator\\(playset_id\\)`,
          "i"
        ),
        `no creator-only ${operation} policy on playset_threats`
      );
      assert.match(
        sql,
        new RegExp(
          `CREATE POLICY "playset_threat_gm_details_${operation.toLowerCase()}_creator" ON public\\.playset_threat_gm_details\\s+FOR ${operation} TO authenticated[\\s\\S]*?private\\.is_playset_creator\\(n\\.playset_id\\)`,
          "i"
        ),
        `no creator-only ${operation} policy on playset_threat_gm_details`
      );
    }
    assert.match(
      sql,
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.playset_threats TO authenticated/i,
      "the creator policies on playset_threats have no table grant"
    );
    assert.match(
      sql,
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.playset_threat_gm_details TO authenticated/i,
      "the creator policies on playset_threat_gm_details have no table grant"
    );
    assert.ok(!/\bTO\s+anon\b/i.test(sql), "signed-out callers are granted access");
  });

  it("gives world threats GM writes and reveal-aware reads, and world GM details to GMs only", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE POLICY "world_threats_select_gm_or_revealed" ON public\.world_threats\s+FOR SELECT TO authenticated USING \(\s*private\.is_world_gm\(world_id\)\s+OR \(shared_with_players AND private\.is_world_viewer\(world_id\)\)\s*\)/i,
      "world threat reads are not GM-every-row / member-revealed-only"
    );
    for (const operation of ["INSERT", "UPDATE", "DELETE"]) {
      assert.match(
        sql,
        new RegExp(
          `CREATE POLICY "world_threats_${operation.toLowerCase()}_gm" ON public\\.world_threats\\s+FOR ${operation} TO authenticated[\\s\\S]*?private\\.is_world_gm\\(world_id\\)`,
          "i"
        ),
        `no GM-only ${operation} policy on world_threats`
      );
      assert.match(
        sql,
        new RegExp(
          `CREATE POLICY "world_threat_gm_details_${operation.toLowerCase()}_gm" ON public\\.world_threat_gm_details\\s+FOR ${operation} TO authenticated[\\s\\S]*?private\\.is_world_gm\\(t\\.world_id\\)`,
          "i"
        ),
        `no GM-only ${operation} policy on world_threat_gm_details`
      );
    }
    assert.match(
      sql,
      /CREATE POLICY "world_threat_gm_details_select_gm" ON public\.world_threat_gm_details\s+FOR SELECT TO authenticated USING \(\s*EXISTS \([\s\S]*?private\.is_world_gm\(t\.world_id\)/i,
      "world GM details are readable by non-GMs"
    );
    assert.match(
      sql,
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.world_threats TO authenticated/i,
      "world_threats has no table grant for its policies"
    );
    assert.match(
      sql,
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.world_threat_gm_details TO authenticated/i,
      "world_threat_gm_details has no table grant for its policies"
    );
  });

  it("registers the copy at step position 70 with the deterministic threat id, keeping menace and rank, starting active and remapping pictures", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO private\.playset_copy_steps \(position, kind, function_name\) VALUES\s*\(\s*70\s*,\s*'threats'\s*,\s*'copy_playset_threats'\s*\)/i,
      "the threat copy is not registered at step position 70"
    );
    const section = functionSection(sql, "private.copy_playset_threats");
    assert.match(
      section,
      /^\(\s*pid text,\s*new_world_id uuid\s*\)\s*RETURNS void\s*LANGUAGE plpgsql\s*SET search_path = ''/i,
      "copy_playset_threats does not take (pid text, new_world_id uuid) returning void with an empty search path"
    );
    assert.match(
      section,
      /INSERT INTO public\.world_threats \([^)]*menace_ticks[^)]*picture_ids[^)]*status[\s\S]*?private\.playset_copy_id\(new_world_id, 'threat', src\.id\)[\s\S]*?src\.menace_ticks[\s\S]*?'active'[\s\S]*?FROM public\.playset_threats src\s+WHERE src\.playset_id = pid/i,
      "the copy does not keep menace under the deterministic threat id, starting active"
    );
    assert.match(
      section,
      /INSERT INTO public\.world_threats \([\s\S]*?src\.rank[\s\S]*?src\.shared_with_players[\s\S]*?src\.sort_order/i,
      "the copy does not keep rank, hidden flag and order"
    );
    // Pictures remap to their copies in order; only pictures of this
    // adventure name anything, so foreign ids drop out.
    assert.match(
      section,
      /array_agg\(private\.playset_copy_id\(new_world_id, 'picture', named\.id\) ORDER BY wanted\.ord\)[\s\S]*?JOIN public\.playset_pictures named\s+ON named\.id = wanted\.pic_id\s+AND named\.playset_id = pid/i,
      "the copy does not remap pictures in order, dropping foreign ones"
    );
    assert.match(
      section,
      /INSERT INTO public\.world_threat_gm_details \([\s\S]*?src\.goal,\s*src\.when_full,\s*src\.notes[\s\S]*?FROM public\.playset_threat_gm_details src\s+JOIN public\.playset_threats item ON item\.id = src\.threat_id\s+WHERE item\.playset_id = pid/i,
      "the copy does not carry the GM details across"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.copy_playset_threats\(text, uuid\) FROM PUBLIC, anon, authenticated/i,
      "the private copy function is not revoked from app roles"
    );
    assert.ok(
      !/GRANT[^;]*EXECUTE ON FUNCTION private\.copy_playset_threats/i.test(sql),
      "the private copy function is granted to an app role"
    );
  });

  it("registers both world tables in the broadcast registry, revealed threats to players and GM details to GMs only", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO private\.world_broadcast_registry \(table_name, family, rule\) VALUES\s*\(\s*'world_threats'\s*,\s*'threats'\s*,\s*'players_see_revealed'\s*\)/i,
      "world_threats is not registered in the broadcast registry"
    );
    assert.match(
      sql,
      /CREATE TRIGGER realtime_broadcast_world_threats\s+AFTER INSERT OR UPDATE OR DELETE ON public\.world_threats\s+FOR EACH ROW EXECUTE FUNCTION private\.broadcast_world_change\('threats', 'players_see_revealed'\)/i,
      "world_threats has no players-see-revealed broadcast trigger"
    );
    assert.match(
      sql,
      /INSERT INTO private\.world_broadcast_registry \(table_name, family, rule\) VALUES[\s\S]*?\(\s*'world_threat_gm_details'/i,
      "world_threat_gm_details is not registered in the broadcast registry"
    );
    assert.match(
      sql,
      /CREATE TRIGGER realtime_broadcast_world_threat_gm_details\s+AFTER INSERT OR UPDATE OR DELETE ON public\.world_threat_gm_details\s+FOR EACH ROW EXECUTE FUNCTION private\.broadcast_world_change\('[a-z_]+', 'gm_only'\)/i,
      "world_threat_gm_details has no GM-only broadcast trigger"
    );
    assert.match(
      sql,
      /\('world_threat_gm_details',\s*'[a-z_]+',\s*'gm_only'\)/i,
      "world_threat_gm_details is not registered as GM-only"
    );
    // A GM-details row reaches its world through its threat, as
    // NPC GM details reach theirs through their NPC.
    const broadcast = functionSection(sql, "private.broadcast_world_change");
    assert.match(
      broadcast,
      /SELECT world_id INTO wid FROM public\.world_threats\s+WHERE id = \(row_data ->> 'threat_id'\)::uuid/i,
      "threat GM details do not resolve their world through their threat"
    );
    assert.match(
      broadcast,
      /key_name := 'threat_id';\s*key_value := row_data -> 'threat_id'/i,
      "threat GM detail deletes are not keyed by threat_id"
    );
    // This migration carries the effective (last) definition of the
    // generic trigger, so it must keep the whole registry contract
    // the #800 test pins against the superseded file: the location
    // and NPC resolutions, a row hidden again dropped for players
    // by key on the shared topic, and no shared topic in the
    // GM-only branch.
    assert.match(
      broadcast,
      /SELECT world_id INTO wid FROM public\.world_locations\s+WHERE id = \(row_data ->> 'location_id'\)::uuid/i,
      "the replacement broadcast lost the location GM-details resolution"
    );
    assert.match(
      broadcast,
      /SELECT world_id INTO wid FROM public\.world_npcs\s+WHERE id = \(row_data ->> 'npc_id'\)::uuid/i,
      "the replacement broadcast lost the NPC GM-details resolution"
    );
    assert.match(
      broadcast,
      /TG_OP = 'UPDATE' AND was_visible AND NOT is_visible[\s\S]*?broadcast_realtime_key_delete\(\s*'campaign-shared:' \|\| cid \|\| ':' \|\| family/i,
      "the replacement broadcast no longer drops a hidden-again row for players"
    );
    const gmOnly = broadcast.slice(broadcast.indexOf("rule = 'gm_only'"));
    assert.ok(gmOnly.length > 0, "the replacement broadcast lost the gm_only branch");
    assert.ok(
      !gmOnly.includes("campaign-shared:"),
      "the replacement broadcast's gm_only branch names a shared topic"
    );
    assert.match(
      broadcast,
      /family text := TG_ARGV\[0\][\s\S]*?rule text := TG_ARGV\[1\]/i,
      "the replacement broadcast lost the trigger-argument form"
    );
    assert.match(
      broadcast,
      /IF TG_NARGS <> 2 THEN[\s\S]*?23514/i,
      "the replacement broadcast lost the argument-count refusal"
    );
    assert.match(broadcast, /'shared_with_players'/i, "the replacement broadcast lost the shared-flag read");
    assert.match(broadcast, /'gm_only'/i, "the replacement broadcast lost the gm_only fallback read");
    assert.match(
      broadcast,
      /COALESCE\(\s*\(to_jsonb\(NEW\) ->> 'world_id'\)::uuid,\s*\(to_jsonb\(NEW\) ->> 'id'\)::uuid\s*\)/i,
      "the replacement broadcast lost the worlds-row own-id fallback"
    );
    assert.match(
      gmOnly,
      /broadcast_realtime_key_delete\(\s*'campaign-gm:' \|\| cid \|\| ':' \|\| family, key_name, key_value/i,
      "the replacement broadcast's GM-only deletes lost the resolved key"
    );
  });

  it("never lets a threat move to another adventure or world by a direct update", () => {
    const sql = text();
    assert.match(
      sql,
      /BEFORE UPDATE OF playset_id ON public\.playset_threats/i,
      "a playset threat can move playsets"
    );
    assert.match(
      sql,
      /BEFORE UPDATE OF world_id ON public\.world_threats/i,
      "a world threat can move worlds"
    );
    assert.ok(
      (sql.match(/RAISE EXCEPTION 'a (?:playset|world) threat cannot move to another (?:playset|world)' USING ERRCODE = '23514'/gi) ?? []).length === 2,
      "both immutability guards do not refuse with 23514"
    );
  });
});
