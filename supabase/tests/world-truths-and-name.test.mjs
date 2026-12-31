import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// A started campaign's world takes the campaign's name and shows
// setting truths only when the adventure uses them (#812, spec
// #708): playsets gain use_setting_truths, off by default, and
// worlds gain show_truths, on by default, so every existing world
// and every world made without an adventure keeps showing its
// truths. The start function copies the adventure's switch onto
// the new world and names the world after the campaign. The
// world's setting follows the campaign ruleset's family: the
// copied_from chain is walked to its root, so Starforged (with or
// without Sundered Isles) and any copy of it, however deep, start
// in the Forge. This static test pins both columns and defaults,
// the start function's name, switch copy and family walk, and its
// unchanged signature, step list, adventure link and grants; the
// live test (worldTruthsAndName.live.test.ts) proves the behaviour
// against a real database.
const FILE = "20270301030000_world_truths_and_name.sql";

const text = () => readFileSync(join(dir, FILE), "utf8");

// The slice of the migration defining one function, from its CREATE
// FUNCTION line up to the next CREATE FUNCTION (or end of file).
const functionSection = (sql, qualifiedName) => {
  const marker = `FUNCTION ${qualifiedName}`;
  const start = sql.indexOf(marker);
  assert.ok(start >= 0, `${qualifiedName} is not defined`);
  const rest = sql.slice(start + marker.length);
  const next = rest.search(/CREATE (?:OR REPLACE )?FUNCTION (?:public|private)\./);
  return next >= 0 ? rest.slice(0, next) : rest;
};

describe("world truths and name migration (#812)", () => {
  it("is the agreed file and sorts after the world playset link migration (#811)", () => {
    assert.match(FILE, /^\d{14}_world_truths_and_name\.sql$/);
    assert.ok(
      FILE.slice(0, 14) > "20270301020000",
      `${FILE} would run before the start function it replaces`
    );
  });

  it("adds use_setting_truths to playsets, not null and off by default (existing adventures included)", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE public\.playsets\s+ADD COLUMN IF NOT EXISTS use_setting_truths boolean NOT NULL DEFAULT false/i,
      "playsets.use_setting_truths is not added NOT NULL DEFAULT false"
    );
  });

  it("adds show_truths to worlds, not null and on by default, so existing worlds keep showing truths", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE public\.worlds\s+ADD COLUMN IF NOT EXISTS show_truths boolean NOT NULL DEFAULT true/i,
      "worlds.show_truths is not added NOT NULL DEFAULT true"
    );
    // Nothing in this migration turns an existing world's truths
    // off: the default above is the only value an existing world
    // can take, and the start function is the only writer below.
    assert.ok(
      !/UPDATE public\.worlds[\s\S]{0,200}show_truths\s*=\s*false/i.test(sql),
      "an existing world is switched off showing truths"
    );
  });

  it("names the started world after the campaign and copies the adventure's truths switch onto it", () => {
    const sql = text();
    const section = functionSection(sql, "public.start_campaign_from_playset");
    assert.match(
      section,
      /SELECT p\.introduction, p\.content_filter, p\.use_setting_truths\s+INTO playset_introduction, playset_content_filter, playset_use_setting_truths\s+FROM public\.playsets p\s+WHERE p\.id = pid/i,
      "the start function does not read the playset's truths switch"
    );
    assert.match(
      section,
      /INSERT INTO public\.worlds \(setting_key, name, introduction, owner_ids, playset_id, show_truths\)[\s\S]*?playset_introduction, ARRAY\[caller\],\s*pid,\s*playset_use_setting_truths\s*\)/i,
      "the start function does not create the world with the adventure's switch"
    );
    // The name in that insert is the campaign's (cname), never the
    // playset's: two campaigns from one adventure are told apart.
    assert.ok(
      !/playset_name/i.test(section),
      "the start function still names the world after the playset"
    );
  });

  it("walks the ruleset copied_from chain however deep, so a copy of a copy of Starforged starts in the Forge", () => {
    const sql = text();
    const section = functionSection(sql, "public.start_campaign_from_playset");
    // The family walk follows copied_from from the campaign's
    // ruleset row, bounded so a cycle cannot loop forever.
    assert.match(
      section,
      /WITH RECURSIVE ruleset_chain[\s\S]*?FROM public\.rulesets r\s+WHERE r\.id = campaign_ruleset[\s\S]*?JOIN public\.rulesets[\s\S]*?ON parent\.id = ruleset_chain\.copied_from/i,
      "the start function does not walk the copied_from chain"
    );
    assert.match(
      section,
      /depth < \d+/i,
      "the copied_from walk is not bounded"
    );
    // Anywhere along the chain, a package naming Starforged,
    // Sundered Isles (Starforged's expansion, whose own ruleset
    // field names Starforged), or an expansion of Starforged makes
    // the family Forge; the package id is read from content with
    // the row id as the built-in fallback, as before (#684).
    assert.match(
      section,
      /COALESCE\(chain\.content->>'_id', chain\.id\) IN \('starforged', 'sundered_isles'\)/i,
      "the family check does not read each chain row's package id"
    );
    assert.match(
      section,
      /chain\.content->>'ruleset' = 'starforged'/i,
      "the family check does not read an expansion's parent ruleset"
    );
    // The setting CASE itself is unchanged from #811/#684: the
    // family answer is normalized onto ruleset_datasworn_id, so
    // the ruleset-to-setting pairing cannot drift.
    assert.match(
      section,
      /CASE WHEN ruleset_datasworn_id = 'starforged' THEN 'the_forge' ELSE 'ironlands' END/i,
      "the start function's ruleset-to-setting mapping changed"
    );
  });

  it("keeps the start function's step list, adventure link, signature, caller check and grants", () => {
    const sql = text();
    const section = functionSection(sql, "public.start_campaign_from_playset");
    assert.match(
      section,
      /SECURITY DEFINER\s+SET search_path = ''/i,
      "the start function is not a definer with a pinned empty search_path"
    );
    assert.match(
      section,
      /RAISE EXCEPTION 'must be signed in to start a campaign from a playset'\s+USING ERRCODE = '42501'/i,
      "signed-out callers are not refused by the start function"
    );
    assert.match(
      section,
      /public\.create_campaign\(cname, ctype, cruleset\)/,
      "the start function no longer creates the campaign"
    );
    // The step list from #799 is kept: one copy function per kind,
    // in position order, called by its stored name with the ids.
    assert.match(
      section,
      /FOR step IN SELECT s\.function_name FROM private\.playset_copy_steps s\s+ORDER BY s\.position\s+LOOP[\s\S]*?EXECUTE format\('SELECT private\.%I\(\$1, \$2\)', step\.function_name\)\s+USING pid, new_world_id/i,
      "the start function no longer walks the step list in position order"
    );
    // The adventure link from #811 is kept, marked for its guard.
    const mark = section.indexOf("set_config('app.world_playset_link'");
    const insert = section.search(/INSERT INTO public\.worlds/i);
    assert.ok(mark >= 0, "the start function does not mark its world insert for the link guard");
    assert.ok(insert > mark, "the start function marks its insert only after inserting");
    assert.match(
      section,
      /UPDATE public\.campaigns c\s+SET world_id = new_world_id,\s+content_filter = playset_content_filter\s+WHERE c\.id = new_campaign_id/i,
      "the start function no longer carries the playset's content filter"
    );
    assert.match(
      section,
      /INSERT INTO public\.playset_starts \(playset_id, campaign_id, world_id, starting_gm_id\)\s+VALUES \(pid, new_campaign_id, new_world_id, caller\)/i,
      "the start function no longer writes the start record"
    );
    assert.match(
      section,
      /jsonb_agg\(pair ORDER BY pair ->> 'sourcePath', pair ->> 'targetPath'\)/i,
      "the start function no longer returns the image copy pairs"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.start_campaign_from_playset\(text, text, text, text\) FROM PUBLIC, anon/i,
      "signed-out callers are not revoked from the start function"
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.start_campaign_from_playset\(text, text, text, text\) TO authenticated/i,
      "signed-in callers are not granted the start function"
    );
  });
});
