import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// The founder of a guided campaign is its GM (#699). Only GMs change the
// roster, so nothing else can make a guided campaign's first GM. These
// checks read the migrations the way the stack applies them (in filename
// order): the last definition of public.create_campaign wins, and the
// migration that redefines it also repairs the campaigns made before.
// The live database proof is in src/api-calls/campaign/campaigns.live.test.ts
// and guidedFounderBackfill.live.test.ts.

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");
const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

const lastCreateCampaign = () => {
  const defining = files.filter((f) =>
    /CREATE OR REPLACE FUNCTION\s+public\.create_campaign\s*\(/i.test(
      readFileSync(join(dir, f), "utf8")
    )
  );
  assert.ok(defining.length > 0, "no migration defines create_campaign");
  const file = defining[defining.length - 1];
  return { file, sql: readFileSync(join(dir, file), "utf8") };
};

// Evaluates the founder's role the way the function's CASE does, for one
// campaign type, so the test asserts the outcome and not the wording.
const founderRole = (sql, ctype) => {
  const match = sql.match(/new_role\s*:=\s*(CASE[\s\S]*?END)\s*;/i);
  assert.ok(match, "create_campaign does not assign new_role with a CASE");
  const body = match[1];
  for (const clause of body.matchAll(
    /WHEN\s+ctype\s*(=|IN)\s*(\([^)]*\)|'[^']*')\s+THEN\s+'([^']*)'/gi
  )) {
    const types = [...clause[2].matchAll(/'([^']*)'/g)].map((m) => m[1]);
    if (types.includes(ctype)) return clause[3];
  }
  const otherwise = body.match(/ELSE\s+'([^']*)'/i);
  assert.ok(otherwise, "the CASE has no ELSE branch");
  return otherwise[1];
};

describe("guided campaign founders are GMs (#699)", () => {
  it("makes the founder of a guided campaign a GM", () => {
    const { file, sql } = lastCreateCampaign();
    assert.equal(
      founderRole(sql, "guided"),
      "gm",
      `${file} still makes the guided founder a player`
    );
  });

  it("keeps co-op founders as GMs and solo founders as players", () => {
    const { sql } = lastCreateCampaign();
    assert.equal(founderRole(sql, "co-op"), "gm");
    assert.equal(founderRole(sql, "solo"), "player");
  });

  it("repairs guided campaigns that have no GM by promoting their founder", () => {
    const { file, sql } = lastCreateCampaign();
    const update = sql.match(
      /UPDATE\s+public\.campaign_members[\s\S]*?;/i
    );
    assert.ok(update, `${file} does not promote existing founders`);
    const text = update[0];
    assert.match(text, /SET\s+role\s*=\s*'gm'/i, "the repair does not set role gm");
    assert.match(text, /type\s*=\s*'guided'/i, "the repair is not limited to guided campaigns");
    assert.match(
      text,
      /created_by/i,
      "the repair does not target the campaign's creator"
    );
    assert.match(
      text,
      /NOT EXISTS[\s\S]*?role\s*=\s*'gm'/i,
      "the repair touches campaigns that already have a GM"
    );
  });

  it("changes roles only: the migration deletes and removes nothing", () => {
    const { file, sql } = lastCreateCampaign();
    const code = sql.replace(/--[^\n]*/g, "");
    assert.doesNotMatch(
      code,
      /\bDELETE\s+FROM\b|\bTRUNCATE\b|\bDROP\s+(TABLE|COLUMN)\b/i,
      `${file} deletes data`
    );
  });
});
