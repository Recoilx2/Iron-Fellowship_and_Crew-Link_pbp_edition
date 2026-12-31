import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Handouts (#816, spec #708): playset_handouts holds an adventure's
// handouts (creator-only, like the existing adventure kinds) and
// world_handouts holds the copies a campaign starts with (world GMs
// read and write every row, campaign members only revealed ones).
// Both carry a title, Markdown text, one library picture reference,
// the shared_with_players flag defaulting to false (hidden until
// revealed), an order, and a check that a row has text, a picture or
// both. The copy runs as step 60 of the start function's step list
// (#799) with the deterministic copy id (kind 'handout'), remapping
// the picture to its copy and dropping one that names nothing in the
// adventure, and world_handouts broadcasts through the registry
// (#800): revealed rows to players, every row to GMs.
const handoutsFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_handouts.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_handouts.sql migration (#816)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, handoutsFile()), "utf8");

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

// The slice defining one function, from its CREATE FUNCTION line to the
// next CREATE FUNCTION (or end of file).
const functionSection = (sql, qualifiedName) => {
  const marker = `CREATE FUNCTION ${qualifiedName}`;
  const start = sql.indexOf(marker);
  assert.ok(start >= 0, `${qualifiedName} is not defined`);
  const rest = sql.slice(start + marker.length);
  const next = rest.search(/CREATE FUNCTION (?:public|private)\./);
  return next >= 0 ? rest.slice(0, next) : rest;
};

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

describe("handouts migration (#816)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on the agreed stamp, after the picture records migration", () => {
    assert.equal(handoutsFile(), "20270301090000_handouts.sql");
    const stamp = handoutsFile().slice(0, 14);
    assert.ok(
      stamp > "20270301060000",
      `${handoutsFile()} would run before the picture records it references`
    );
  });

  it("creates both handout tables with title, Markdown text, one picture reference, the hidden flag defaulting to false, and an order", () => {
    const sql = text();
    for (const [table, parent, parentRef] of [
      [
        "playset_handouts",
        "playset_id",
        /playset_id\s+text\s+NOT NULL\s+REFERENCES\s+public\.playsets\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i,
      ],
      [
        "world_handouts",
        "world_id",
        /world_id\s+uuid\s+NOT NULL\s+REFERENCES\s+public\.worlds\s*\(\s*id\s*\)\s+ON DELETE CASCADE/i,
      ],
    ]) {
      const section = tableSection(sql, table);
      assert.match(
        section,
        parentRef,
        `${table} does not hang off its parent`
      );
      assert.match(
        section,
        /title\s+text\s+NOT NULL/i,
        `${table} is missing its title`
      );
      assert.match(
        section,
        /\btext\s+text\s+NOT NULL/i,
        `${table} is missing its Markdown text`
      );
      assert.match(
        section,
        /picture_id\s+uuid\s+NULL/i,
        `${table} is missing its one picture reference`
      );
      assert.match(
        section,
        /shared_with_players\s+boolean\s+NOT NULL\s+DEFAULT\s+false/i,
        `${table} does not start hidden (shared_with_players default false)`
      );
      assert.match(
        section,
        /sort_order\s+integer\s+NOT NULL/i,
        `${table} is missing its order`
      );
      assert.match(
        section,
        /created_at\s+timestamptz\s+NOT NULL\s+DEFAULT\s+now\(\)/i,
        `${table} is missing its creation time`
      );
      assert.match(
        section,
        /updated_at\s+timestamptz\s+NOT NULL\s+DEFAULT\s+now\(\)/i,
        `${table} is missing its update time`
      );
      void parent;
    }
    assert.match(
      sql,
      /playset_handouts_updated_at[\s\S]*?BEFORE UPDATE ON public\.playset_handouts[\s\S]*?handle_playset_updated_at/i,
      "playset handouts have no updated_at trigger"
    );
    assert.match(
      sql,
      /world_handouts_updated_at[\s\S]*?BEFORE UPDATE ON public\.world_handouts[\s\S]*?handle_world_updated_at/i,
      "world handouts have no updated_at trigger"
    );
  });

  it("requires text, a picture or both on every row", () => {
    const sql = text();
    for (const table of ["playset_handouts", "world_handouts"]) {
      const section = tableSection(sql, table);
      assert.match(
        section,
        new RegExp(
          `CONSTRAINT ${table}_has_content CHECK\\s*\\(\\s*char_length\\(trim\\(text\\)\\)\\s*>\\s*0\\s+OR\\s+picture_id\\s+IS NOT NULL\\s*\\)`,
          "i"
        ),
        `${table} does not refuse a row with neither text nor a picture`
      );
    }
  });

  it("lets only an adventure's creator read and write its handouts, and grants nothing to anon", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.playset_handouts\s+ENABLE ROW LEVEL SECURITY/i,
      "playset_handouts has no row-level security"
    );
    assert.match(
      sql,
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.playset_handouts TO authenticated/i,
      "the creator policies have no table grant"
    );
    for (const op of ["select", "insert", "update", "delete"]) {
      const body = policyBody(sql, `playset_handouts_${op}_creator`);
      assert.match(
        body,
        new RegExp(`\\bFOR ${op.toUpperCase()}\\b`, "i"),
        `the ${op} policy is not a FOR ${op.toUpperCase()} policy`
      );
      assert.match(
        body,
        /private\.is_playset_creator\(playset_id\)/i,
        `${op} on playset_handouts does not require the creator`
      );
    }
    const update = policyBody(sql, "playset_handouts_update_creator");
    assert.equal(
      update.match(/private\.is_playset_creator\(playset_id\)/gi)?.length,
      2,
      "the update policy does not require the creator in USING and WITH CHECK"
    );
    assert.ok(!/\bTO\s+anon\b/i.test(sql), "signed-out callers are granted access");
  });

  it("lets world GMs read and write every world handout, campaign members only revealed ones, and grants nothing to anon", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.world_handouts\s+ENABLE ROW LEVEL SECURITY/i,
      "world_handouts has no row-level security"
    );
    assert.match(
      sql,
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.world_handouts TO authenticated/i,
      "world_handouts is not granted to signed-in callers"
    );
    const select = policyBody(sql, "world_handouts_select_shared_or_gm");
    assert.match(select, /\bFOR SELECT\b/i);
    assert.match(
      select,
      /private\.is_world_gm\(world_id\)[\s\S]*?shared_with_players\s+AND\s+private\.is_world_viewer\(world_id\)/i,
      "the select policy does not admit world GMs and revealed-row viewers"
    );
    for (const op of ["INSERT", "UPDATE", "DELETE"]) {
      const body = policyBody(
        sql,
        `world_handouts_${op.toLowerCase()}_gm`
      );
      assert.match(
        body,
        new RegExp(`\\bFOR ${op}\\b`, "i"),
        `the ${op} policy is not a FOR ${op} policy`
      );
      assert.match(
        body,
        /private\.is_world_gm\(world_id\)/i,
        `${op} on world_handouts does not require a world GM`
      );
    }
    const update = policyBody(sql, "world_handouts_update_gm");
    assert.equal(
      update.match(/private\.is_world_gm\(world_id\)/gi)?.length,
      2,
      "the update policy does not require a world GM in USING and WITH CHECK"
    );
  });

  it("never lets a handout move to another adventure or world by a direct update", () => {
    const sql = text();
    assert.match(
      sql,
      /BEFORE UPDATE OF playset_id ON public\.playset_handouts/i,
      "a playset handout can move playsets"
    );
    assert.match(
      sql,
      /BEFORE UPDATE OF world_id ON public\.world_handouts/i,
      "a world handout can move worlds"
    );
    assert.ok(
      (sql.match(/RAISE EXCEPTION 'a (?:playset|world) handout cannot move to another (?:playset|world)' USING ERRCODE = '23514'/gi) ?? []).length === 2,
      "both immutability guards do not refuse with 23514"
    );
  });

  it("registers the copy at step position 60 with the deterministic handout id, remapping the picture to its copy and dropping one that names nothing in the adventure", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO private\.playset_copy_steps \(position, kind, function_name\) VALUES\s*\(\s*60\s*,\s*'handouts'\s*,\s*'copy_playset_handouts'\s*\)/i,
      "the handout copy is not registered at step position 60"
    );
    const section = functionSection(sql, "private.copy_playset_handouts");
    assert.match(
      section,
      /^\(\s*pid text,\s*new_world_id uuid\s*\)\s*RETURNS void\s*LANGUAGE plpgsql\s*SET search_path = ''/i,
      "copy_playset_handouts does not take (pid text, new_world_id uuid) returning void with an empty search path"
    );
    assert.ok(
      !/SECURITY DEFINER/i.test(section),
      "the private copy function is a security definer; the start function owns the caller check"
    );
    assert.match(
      section,
      /INSERT INTO public\.world_handouts \([^)]*title[^)]*\btext\b[^)]*picture_id[^)]*shared_with_players[^)]*sort_order[\s\S]*?private\.playset_copy_id\(new_world_id, 'handout', src\.id\)/i,
      "handouts do not copy with deterministic handout ids carrying title, text, picture, hidden flag and order"
    );
    assert.match(
      section,
      /private\.playset_copy_id\(new_world_id, 'picture', named\.id\)[\s\S]*?FROM public\.playset_pictures named\s+WHERE named\.id = src\.picture_id\s+AND named\.playset_id = pid/i,
      "a handout's picture is not remapped to its copy only when it names a picture of this adventure"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.copy_playset_handouts\(text, uuid\) FROM PUBLIC, anon, authenticated/i,
      "the private copy function is not revoked from app roles"
    );
    assert.ok(
      !/GRANT[^;]*EXECUTE ON FUNCTION private\.copy_playset_handouts/i.test(sql),
      "the private copy function is granted to an app role"
    );
  });

  it("registers world_handouts in the broadcast registry with a players-see-revealed trigger", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO private\.world_broadcast_registry \(table_name, family, rule\) VALUES\s*\(\s*'world_handouts'\s*,\s*'handouts'\s*,\s*'players_see_revealed'\s*\)/i,
      "world_handouts is not registered in the broadcast registry"
    );
    assert.match(
      sql,
      /CREATE TRIGGER realtime_broadcast_world_handouts\s+AFTER INSERT OR UPDATE OR DELETE ON public\.world_handouts\s+FOR EACH ROW EXECUTE FUNCTION private\.broadcast_world_change\('handouts', 'players_see_revealed'\)/i,
      "world_handouts has no players-see-revealed broadcast trigger"
    );
  });
});
