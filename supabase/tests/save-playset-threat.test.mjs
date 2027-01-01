import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Saving an adventure threat by hand (#840, spec #708): one
// creator-only database function saves a threat and its GM details in
// one call -- under the id the form picked when it opened, so a
// save after a lost reply updates that one threat instead of adding a
// second, with exactly one GM details row. The threat's name, rank,
// what players see and the reveal flag are the row's; the goal, what
// happens when the track fills and the GM's notes are its GM details
// row's. Nothing outside the shape is written: an unknown field, a
// rank nobody knows, menace ticks outside the forty-tick track or a
// blank name is refused with 23514, and anyone but the adventure's
// creator with 42501 -- writing nothing. Its pictures stay as they
// are (the library picker ticket's job), and the row rule is what
// decides who may write, so the function is SECURITY INVOKER. The
// live test proves the save itself; this one pins the file's shape,
// its security settings and its refusals.
const saveFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_save_playset_threat.sql")
  );
  assert.equal(files.length, 1, "expected one *_save_playset_threat.sql migration (#840)");
  return files[0];
};

const text = () => readFileSync(join(dir, saveFile()), "utf8");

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

describe("save playset threat migration (#840)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on the agreed stamp, after the threats and menace it builds on", () => {
    assert.equal(saveFile(), "20270301230000_save_playset_threat.sql");
    const stamp = saveFile().slice(0, 14);
    for (const predecessor of [
      "20270301100000_threats.sql",
      "20270301110000_mark_threat_menace.sql",
      "20270301190000_apply_places_npcs.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${saveFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("defines one save_playset_threat(adventure id, threat) returning the saved id under a name of its own, invoker-rights with an empty search path so the row rules decide", () => {
    const sql = text();
    const section = functionSection(sql, "public.save_playset_threat");
    assert.match(
      section,
      /^\(\s*p_playset_id text,\s*p_threat jsonb\s*\)\s*RETURNS TABLE \(saved_threat_id uuid\)\s*LANGUAGE plpgsql\s*SECURITY INVOKER\s*SET search_path = ''/i,
      "save_playset_threat does not take (p_playset_id text, p_threat jsonb) returning the saved id as a SECURITY INVOKER function with an empty search path"
    );
    // The returned column keeps a name of its own: `threat_id` would be
    // ambiguous with the GM details row's column inside this function
    // (the live test caught Postgres refusing exactly that).
    assert.ok(
      !/RETURNS TABLE \(threat_id /i.test(section),
      "the returned column is named threat_id, which is ambiguous with the GM details row's column"
    );
    assert.ok(
      !/SECURITY DEFINER/i.test(sql),
      "the threat save runs as its definer, so the creator-only row rules no longer decide who may write"
    );
  });

  it("checks the caller from auth.uid() is the adventure's creator and refuses anyone else with 42501", () => {
    const section = functionSection(text(), "public.save_playset_threat");
    assert.match(
      section,
      /auth\.uid\(\)/i,
      "save_playset_threat does not check the caller from auth.uid()"
    );
    assert.match(
      section,
      /private\.is_playset_creator\(/i,
      "save_playset_threat does not require the adventure's creator"
    );
    assert.match(
      section,
      /RAISE EXCEPTION[^;]*ERRCODE = '42501'/i,
      "a caller who is not the adventure's creator is not refused with 42501"
    );
  });

  it("refuses a threat shape it cannot write with 23514, never guessing at it", () => {
    const section = functionSection(text(), "public.save_playset_threat");
    // The id the form chose is required: it is what makes a retry an
    // update.
    assert.match(
      section,
      /'id'/i,
      "the save does not read the form-chosen id"
    );
    assert.match(
      section,
      /RAISE EXCEPTION[^;]*needs a name[^;]*ERRCODE = '23514'/i,
      "a threat without a name is not refused with 23514"
    );
    assert.match(
      section,
      /RAISE EXCEPTION[^;]*unknown threat rank[^;]*ERRCODE = '23514'/i,
      "a rank nobody knows is not refused with 23514"
    );
    for (const rank of RANKS) {
      assert.ok(
        section.includes(`'${rank}'`),
        `the save does not accept the ${rank} rank`
      );
    }
    assert.match(
      section,
      /'dangerous'/i,
      "a threat saved without a rank does not default to dangerous"
    );
    assert.match(
      section,
      /RAISE EXCEPTION[^;]*menace[^;]*ERRCODE = '23514'/i,
      "menace ticks outside the forty-tick track are not refused with 23514"
    );
    assert.match(
      section,
      /RAISE EXCEPTION[^;]*does not know[^;]*ERRCODE = '23514'/i,
      "fields the save does not know are not refused with 23514"
    );
  });

  it("writes the threat under the form-chosen id and one GM details row by that id, so a repeat save updates instead of copying", () => {
    const sql = text();
    const section = functionSection(sql, "public.save_playset_threat");
    assert.match(
      section,
      /INSERT INTO public\.playset_threats/i,
      "the save does not insert the threat"
    );
    assert.match(
      section,
      /UPDATE public\.playset_threats[\s\S]*?WHERE t\.id = v_(?:id|threat_id)/i,
      "the save does not update the threat by the form-chosen id"
    );
    assert.match(
      section,
      /ON CONFLICT \(threat_id\) DO UPDATE/i,
      "a repeat save does not update the one GM details row"
    );
    for (const column of ["goal", "when_full", "notes"]) {
      assert.ok(
        section.includes(column),
        `the save does not write the threat's ${column} GM detail`
      );
    }
    // The threat's own fields, in the names the form and the kind
    // definition already use.
    for (const column of [
      "menace_ticks",
      "description",
      "shared_with_players",
      "rank",
      "name",
    ]) {
      assert.ok(
        section.includes(column),
        `the save does not write the threat's ${column}`
      );
    }
    // The save's pictures are the library picker ticket's: an edit
    // save must leave the stored ids alone.
    const update = section.match(
      /UPDATE public\.playset_threats[\s\S]*?WHERE t\.id = v_(?:id|threat_id)/i
    );
    assert.ok(update, "no threat update by the given id");
    assert.ok(
      !/picture_ids|sort_order/i.test(update[0]),
      "a threat save changes its pictures or its order"
    );
  });

  it("refuses an id belonging to another adventure instead of moving that threat", () => {
    const section = functionSection(text(), "public.save_playset_threat");
    assert.match(
      section,
      /RAISE EXCEPTION[^;]*another playset[^;]*ERRCODE = '23514'/i,
      "an id from another adventure is not refused with 23514"
    );
    // The update by that id sets the fields the form carries only:
    // assigning playset_id would move a threat between adventures.
    const update = section.match(
      /UPDATE public\.playset_threats[\s\S]*?WHERE t\.id = v_id/i
    );
    assert.ok(update, "no threat update by the form-chosen id");
    assert.ok(
      !/playset_id/i.test(update[0]),
      "the save assigns playset_id, which would move a threat between adventures"
    );
  });

  it("grants execute to signed-in callers only", () => {
    const sql = text();
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.save_playset_threat\(text, jsonb\) FROM PUBLIC, anon;\s*GRANT EXECUTE ON FUNCTION public\.save_playset_threat\(text, jsonb\) TO authenticated/i,
      "signed-in callers are not the only ones granted save_playset_threat (PUBLIC/anon revoked first)"
    );
    assert.ok(
      !/GRANT EXECUTE ON FUNCTION public\.save_playset_threat\(text, jsonb\)[^;]*TO anon\b/i.test(
        sql
      ),
      "the threat save is granted to signed-out callers"
    );
  });

  it("is additive: no row-rule, table or column changes, and no data removed", () => {
    const sql = text();
    assert.ok(!/DROP\s+(TABLE|COLUMN|POLICY)/i.test(sql), "migration drops something");
    assert.ok(
      !/CREATE POLICY|ALTER TABLE.*ROW LEVEL/i.test(sql),
      "migration changes a row rule"
    );
    assert.ok(!/DELETE\s+FROM|TRUNCATE/i.test(sql), "migration removes data");
  });
});
