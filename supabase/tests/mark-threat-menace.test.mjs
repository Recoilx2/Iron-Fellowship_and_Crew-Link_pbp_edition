import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
const modulePath = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "functions",
  "shared",
  "menaceAmounts.ts"
);

// Marking menace (#818, spec #708): the amounts module shared by the
// browser and the server functions and the SQL rank helper carry the
// same per-rank ticks, and one SECURITY DEFINER database function marks
// a world threat -- by rank unless given ticks, capped at the forty
// tick track, setting goal achieved in the same statement when the
// track fills -- checking the caller from auth.uid() is a world GM,
// granted to signed-in callers only. The live test proves the marking;
// this test pins the SQL amounts to the module's and the security
// settings.
const markFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_mark_threat_menace.sql")
  );
  assert.equal(files.length, 1, "expected one *_mark_threat_menace.sql migration (#818)");
  return files[0];
};

const text = () => readFileSync(join(dir, markFile()), "utf8");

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

describe("mark threat menace migration (#818)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on the agreed stamp, after the threats tables", () => {
    assert.equal(markFile(), "20270301110000_mark_threat_menace.sql");
    const stamp = markFile().slice(0, 14);
    assert.ok(stamp > "20270301100000", `${markFile()} would run before the threats migration it extends`);
  });

  it("keeps the SQL rank amounts matching the shared module's, in one private helper", async () => {
    const { menaceTicksForRank, MENACE_TRACK_TICKS } = await import(
      pathToFileURL(modulePath).href
    );
    const sql = text();
    const helper = functionSection(sql, "private.menace_ticks_for_rank");
    assert.match(
      helper,
      /^\(\s*p_rank text\s*\)\s*RETURNS integer/i,
      "the rank helper does not take (p_rank text) returning integer"
    );
    assert.match(helper, /SET search_path = ''/i, "the rank helper does not pin an empty search path");
    for (const rank of RANKS) {
      const expected = menaceTicksForRank(rank);
      assert.match(
        helper,
        new RegExp(`WHEN '${rank}' THEN ${expected}\\b`, "i"),
        `the SQL helper's ${rank} amount (${expected}) does not match the module's`
      );
    }
    assert.match(
      helper,
      /RAISE EXCEPTION[\s\S]*?ERRCODE = '23514'/i,
      "the rank helper does not refuse an unknown rank with 23514"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.menace_ticks_for_rank\(text\) FROM PUBLIC, anon, authenticated/i,
      "the private rank helper is not revoked from app roles"
    );
    assert.ok(
      !/GRANT[^;]*EXECUTE ON FUNCTION private\.menace_ticks_for_rank/i.test(sql),
      "the private rank helper is granted to an app role"
    );
    assert.equal(MENACE_TRACK_TICKS, 40, "the module's track is not forty ticks");
  });

  it("defines mark_threat_menace as one SECURITY DEFINER function checking the world GM from auth.uid()", () => {
    const sql = text();
    const section = functionSection(sql, "public.mark_threat_menace");
    assert.match(
      section,
      /^\(\s*p_threat_id uuid,\s*p_ticks integer DEFAULT NULL\s*\)\s*RETURNS TABLE \(menace_ticks integer, status text\)\s*LANGUAGE plpgsql\s*SECURITY DEFINER\s*SET search_path = ''/i,
      "mark_threat_menace does not take (p_threat_id uuid, p_ticks integer DEFAULT NULL) returning (menace_ticks, status) as a definer with an empty search path"
    );
    assert.match(
      section,
      /auth\.uid\(\)/i,
      "mark_threat_menace does not check the caller from auth.uid()"
    );
    assert.match(
      section,
      /private\.is_world_gm\(/i,
      "mark_threat_menace does not require a world GM"
    );
    assert.match(
      section,
      /RAISE EXCEPTION[^;]*only a world GM[^;]*ERRCODE = '42501'/i,
      "a caller who is not a world GM is not refused with 42501"
    );
  });

  it("marks by rank unless given ticks, caps at forty and achieves the goal in the same statement", () => {
    const sql = text();
    const section = functionSection(sql, "public.mark_threat_menace");
    assert.match(
      section,
      /COALESCE\(\s*p_ticks,\s*private\.menace_ticks_for_rank\(/i,
      "a mark without given ticks does not add the rank's amount"
    );
    assert.match(
      section,
      /UPDATE public\.world_threats[\s\S]*?LEAST\(40,[\s\S]*?'goal_achieved'/i,
      "the mark does not cap at forty and set goal achieved in the one update"
    );
    assert.match(
      section,
      /menace_ticks \+ v_add\s*\)\s*>= 40[\s\S]*?THEN 'goal_achieved'[\s\S]*?ELSE t\.status/i,
      "a filled track does not set goal achieved while other statuses stay"
    );
    assert.match(
      section,
      /v_add := LEAST\(40, COALESCE\(p_ticks, private\.menace_ticks_for_rank\(/i,
      "the added ticks are capped before the addition, so a huge given count cannot overflow int4"
    );
    assert.match(
      section,
      /WHEN t\.status = 'active' AND LEAST\(40, t\.menace_ticks \+ v_add\) >= 40 THEN 'goal_achieved'/i,
      "only an active threat filling its track achieves the goal; a defeated threat stays defeated"
    );
    assert.match(
      section,
      /RETURN NEXT;/i,
      "the function emits its (menace_ticks, status) row instead of ending bare"
    );
    assert.ok(
      !/^\s*RETURN;\s*$/m.test(section),
      "a bare RETURN in a RETURNS TABLE function would emit no row"
    );
    assert.match(
      section,
      /p_ticks < 0[\s\S]*?ERRCODE = '23514'/i,
      "negative ticks are not refused with 23514 (undoing a mark is a later spec)"
    );
    assert.ok(!/chat/i.test(sql), "marking menace posts to chat");
  });

  it("grants execute to signed-in callers only", () => {
    const sql = text();
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.mark_threat_menace\(uuid, integer\) FROM PUBLIC, anon;\s*GRANT EXECUTE ON FUNCTION public\.mark_threat_menace\(uuid, integer\) TO authenticated/i,
      "signed-in callers are not the only ones granted mark_threat_menace (PUBLIC/anon revoked first)"
    );
  });
});
