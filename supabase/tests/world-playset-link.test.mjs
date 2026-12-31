import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// A campaign's world records the adventure it started from (#811,
// spec #708): worlds gain a nullable playset_id naming the playset
// (adventure) they started from, backfilled from playset_starts, set
// only by the start function. A client insert setting it or an update
// changing it is refused (guard trigger, following the campaign-note
// guard), and private.is_gm_of_world_using_playset answers whether
// the caller is a GM of a world linked to a given playset, for the
// book, picture and storage rules that come later. This static test
// pins the column, the backfill statement and its predicate, the
// guard and the helper's shape and security settings; the live test
// (worldPlaysetLink.live.test.ts) proves starting links the world
// and that a client's own insert/update setting the link is refused.
const FILE = "20270301020000_world_playset_link.sql";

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

describe("world playset link migration (#811)", () => {
  it("is the agreed file and sorts after the playset copy steps migration (#799)", () => {
    assert.match(FILE, /^\d{14}_world_playset_link\.sql$/);
    assert.ok(
      FILE.slice(0, 14) > "20270301000000",
      `${FILE} would run before the start function it replaces`
    );
  });

  it("adds a nullable playset_id to worlds referencing playsets, with no delete action", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE public\.worlds\s+ADD COLUMN IF NOT EXISTS playset_id text\s+REFERENCES public\.playsets \(id\)/i,
      "worlds.playset_id is not added as a nullable reference to playsets"
    );
    assert.ok(
      !/playset_id text NOT NULL/i.test(sql),
      "worlds.playset_id must stay nullable (a world made without an adventure has no link)"
    );
    assert.ok(
      !/playset_id text[\s\S]{0,120}ON DELETE (?:CASCADE|SET NULL|RESTRICT)/i.test(sql),
      "the link's delete behaviour must stay no action here"
    );
  });

  it("backfills the link from each world's start record, only where it is still empty", () => {
    const sql = text();
    assert.match(
      sql,
      /UPDATE public\.worlds AS w\s+SET playset_id = s\.playset_id\s+FROM public\.playset_starts AS s\s+WHERE s\.world_id = w\.id\s+AND w\.playset_id IS NULL/i,
      "the backfill does not link each world from its start record where the link is still empty"
    );
  });

  it("guards the link with a trigger refusing client inserts that set it and updates that change it", () => {
    const sql = text();
    const section = functionSection(sql, "private.enforce_world_playset_link");
    assert.match(section, /RETURNS trigger/i, "the guard is not a trigger function");
    assert.match(
      section,
      /SECURITY DEFINER\s+SET search_path = ''/i,
      "the guard is not a definer with a pinned empty search_path"
    );
    assert.match(
      section,
      /IF\s+\(select auth\.uid\(\)\) IS NULL THEN\s+RETURN NEW;/i,
      "service-key and migration work (no signed-in person) does not pass the guard"
    );
    assert.match(
      section,
      /NEW\.playset_id IS NOT NULL[\s\S]*?42501/i,
      "an insert setting the link is not refused with 42501"
    );
    assert.match(
      section,
      /NEW\.playset_id IS DISTINCT FROM OLD\.playset_id[\s\S]*?42501/i,
      "an update changing the link is not refused with 42501"
    );
    assert.match(
      sql,
      /CREATE TRIGGER worlds_playset_link_guard_insert\s+BEFORE INSERT ON public\.worlds[\s\S]*?EXECUTE FUNCTION private\.enforce_world_playset_link\(\)/i,
      "no BEFORE INSERT guard trigger on worlds"
    );
    assert.match(
      sql,
      /CREATE TRIGGER worlds_playset_link_guard_update\s+BEFORE UPDATE(?: OF playset_id)? ON public\.worlds[\s\S]*?EXECUTE FUNCTION private\.enforce_world_playset_link\(\)/i,
      "no BEFORE UPDATE guard trigger on worlds"
    );
  });

  it("lets the start function set the link, keeping its step list, signature, grants and caller check", () => {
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
    // The start function marks its own world insert for the guard, and
    // the insert names the playset the campaign was started from.
    const mark = section.indexOf("set_config('app.world_playset_link'");
    const insert = section.search(/INSERT INTO public\.worlds/i);
    assert.ok(mark >= 0, "the start function does not mark its world insert for the guard");
    assert.ok(insert > mark, "the start function marks its insert only after inserting");
    assert.match(
      section,
      /INSERT INTO public\.worlds \(setting_key, name, introduction, owner_ids, playset_id\)[\s\S]*?playset_name, playset_introduction, ARRAY\[caller\],\s*pid\s*\)/i,
      "the start function does not set the new world's playset link to the playset it started from"
    );
    // The step list from #799 is kept: one copy function per kind, in
    // position order, called by its stored name with the ids.
    assert.match(
      section,
      /FOR step IN SELECT s\.function_name FROM private\.playset_copy_steps s\s+ORDER BY s\.position\s+LOOP/i,
      "the start function no longer walks the step list in position order"
    );
    assert.match(
      section,
      /EXECUTE format\('SELECT private\.%I\(\$1, \$2\)', step\.function_name\)\s+USING pid, new_world_id/i,
      "the start function no longer calls each listed copy function by its stored name"
    );
    // The rest of the #799 body rides along unchanged: the campaign
    // through create_campaign, the playset's content filter onto it,
    // the start record, and the image copy pairs. Pinning them here
    // keeps drift in this copied body from passing the node suite
    // (the live test is the behavioural proof, not a substitute).
    assert.match(
      section,
      /public\.create_campaign\(cname, ctype, cruleset\)/,
      "the start function no longer creates the campaign"
    );
    assert.match(
      section,
      /SELECT p\.name, p\.introduction, p\.content_filter\s+INTO playset_name, playset_introduction, playset_content_filter\s+FROM public\.playsets p\s+WHERE p\.id = pid/i,
      "the start function no longer reads the playset's content filter"
    );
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
      section,
      /CASE WHEN ruleset_datasworn_id = 'starforged' THEN 'the_forge' ELSE 'ironlands' END/i,
      "the start function's ruleset-to-setting mapping changed"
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

  it("answers GM-of-a-linked-world through the world GM helper, as a private definer keeping default execute rights", () => {
    const sql = text();
    const section = functionSection(sql, "private.is_gm_of_world_using_playset");
    assert.match(
      section,
      /\(\s*pid text\s*\)\s+RETURNS boolean\s+LANGUAGE sql\s+STABLE\s+SECURITY DEFINER\s+SET search_path = ''/i,
      "the helper is not a stable security definer with a pinned empty search_path taking the playset id"
    );
    assert.match(
      section,
      /FROM public\.worlds w\s+WHERE w\.playset_id = pid\s+AND private\.is_world_gm\(w\.id\)/i,
      "the helper does not test GM membership of a world whose link names the playset"
    );
    // Private helpers keep the default execute rights the existing
    // row-rule helpers keep: no grant or revoke names this one.
    assert.ok(
      !/(?:GRANT|REVOKE)[^;]*EXECUTE ON FUNCTION private\.is_gm_of_world_using_playset/i.test(sql),
      "the helper's execute rights were changed from the default"
    );
  });
});
