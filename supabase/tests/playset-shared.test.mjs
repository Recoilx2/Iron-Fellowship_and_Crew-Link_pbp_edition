import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Adventures become private to their creator unless shared (#828, spec
// #708): playsets gain a `shared` switch, off for every new adventure
// and on for every adventure that exists at migration time, so no list
// changes for anyone; the creator reads a row and every other signed-in
// user reads it only while it is shared; the start function refuses
// anyone who is neither the creator nor starting from a shared
// adventure. This static test pins the column and its default, the
// backfill, the row rule and the refusal, and the start function's
// unchanged step list, adventure link, signature and grants; the live
// test (privateAdventures.live.test.ts) proves the behaviour against a
// real database.
const FILE = "20270301040000_playset_shared.sql";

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

describe("playset shared migration (#828)", () => {
  it("is the agreed file and sorts after the start function it replaces (#812)", () => {
    assert.match(FILE, /^\d{14}_playset_shared\.sql$/);
    assert.ok(
      FILE.slice(0, 14) > "20270301030000",
      `${FILE} would run before the start function it replaces`
    );
  });

  it("adds the shared switch to playsets, not null and off by default, so every new adventure is private", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE public\.playsets\s+ADD COLUMN IF NOT EXISTS shared boolean NOT NULL DEFAULT false/i,
      "playsets.shared is not added NOT NULL DEFAULT false"
    );
  });

  it("shares every adventure that exists at migration time: the backfill has no predicate that skips a row", () => {
    const sql = text();
    // Exactly the one backfill, setting the switch on for the whole
    // table: a WHERE clause here would leave an adventure private
    // and change someone's list.
    const backfills = [
      ...sql.matchAll(/UPDATE public\.playsets\s+SET\s+shared\s*=\s*true([^;]*);/gi),
    ];
    assert.equal(
      backfills.length,
      1,
      "the migration does not share every existing adventure exactly once"
    );
    assert.equal(
      backfills[0][1].trim(),
      "",
      `the backfill skips rows: ${backfills[0][1].trim()}`
    );
    // And nothing in the migration switches a row back off.
    assert.ok(
      !/shared\s*=\s*false/i.test(sql),
      "the migration turns an existing adventure's sharing off"
    );
  });

  it("lets the creator read a row and every other signed-in user read it only while it is shared", () => {
    const sql = text();
    assert.match(
      sql,
      /DROP POLICY IF EXISTS "playsets_select_signed_in" ON public\.playsets;/i,
      "the read-every-row policy is still there beside the new one"
    );
    assert.match(
      sql,
      /CREATE POLICY "playsets_select_creator_or_shared" ON public\.playsets\s+FOR SELECT TO authenticated\s+USING \(shared OR creator = \(select auth\.uid\(\)\)\)/i,
      "the row rule is not the creator or a shared adventure"
    );
    // The write rules stay creator-only: no other policy is touched.
    assert.equal(
      [...sql.matchAll(/POLICY "playsets_(insert|update|delete)[^"]*"/gi)].length,
      0,
      "the migration changes a write rule"
    );
  });

  it("refuses a caller who is neither the creator nor starting from a shared adventure, before any campaign exists", () => {
    const sql = text();
    const section = functionSection(sql, "public.start_campaign_from_playset");
    // The read from #812 is kept whole, so its column list and the
    // filter carry are unchanged; the creator and the switch are read
    // beside it.
    assert.match(
      section,
      /SELECT p\.introduction, p\.content_filter, p\.use_setting_truths\s+INTO playset_introduction, playset_content_filter, playset_use_setting_truths\s+FROM public\.playsets p\s+WHERE p\.id = pid/i,
      "the start function no longer reads the adventure's introduction and filter"
    );
    assert.match(
      section,
      /SELECT p\.creator, p\.shared\s+INTO playset_creator, playset_shared\s+FROM public\.playsets p\s+WHERE p\.id = pid/i,
      "the start function does not read the adventure's creator and switch"
    );
    assert.match(
      section,
      /IF NOT \(playset_creator = caller OR playset_shared\) THEN\s+RAISE EXCEPTION[^;]*USING ERRCODE = '42501';/i,
      "the start function does not refuse a private adventure with 42501"
    );
    // The refusal comes before the campaign is created, so a refused
    // start leaves no campaign, world or start record behind.
    const refusal = section.indexOf("IF NOT (playset_creator = caller OR playset_shared)");
    const create = section.indexOf("public.create_campaign(cname, ctype, cruleset)");
    assert.ok(refusal >= 0, "the refusal is missing");
    assert.ok(
      create > refusal,
      "the start function creates the campaign before it refuses the caller"
    );
  });

  it("keeps the start function's signature, caller check, step list, adventure link and grants", () => {
    const sql = text();
    const section = functionSection(sql, "public.start_campaign_from_playset");
    assert.match(
      section,
      /RETURNS TABLE \(campaign_id uuid, world_id uuid, playset_start_id uuid, image_copies jsonb\)/i,
      "the start function's return shape changed"
    );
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
    // The step list from #799 is kept: one copy function per kind, in
    // position order, called by its stored name with the ids.
    assert.match(
      section,
      /FOR step IN SELECT s\.function_name FROM private\.playset_copy_steps s\s+ORDER BY s\.position\s+LOOP[\s\S]*?EXECUTE format\('SELECT private\.%I\(\$1, \$2\)', step\.function_name\)\s+USING pid, new_world_id/i,
      "the start function no longer walks the step list in position order"
    );
    // The adventure link from #811 is kept, marked for its guard, and
    // the world keeps the adventure's truths switch (#812).
    const mark = section.indexOf("set_config('app.world_playset_link'");
    const insert = section.search(/INSERT INTO public\.worlds/i);
    assert.ok(mark >= 0, "the start function does not mark its world insert for the link guard");
    assert.ok(insert > mark, "the start function marks its insert only after inserting");
    assert.match(
      section,
      /INSERT INTO public\.worlds \(setting_key, name, introduction, owner_ids, playset_id, show_truths\)/i,
      "the started world no longer carries the adventure link and truths switch"
    );
    assert.match(
      section,
      /INSERT INTO public\.playset_starts \(playset_id, campaign_id, world_id, starting_gm_id\)\s+VALUES \(pid, new_campaign_id, new_world_id, caller\)/i,
      "the start function no longer writes the start record"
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
    // The refusal is the only new rule: no helper function, and no
    // grant to anyone but signed-in callers.
    assert.equal(
      [...sql.matchAll(/GRANT EXECUTE ON FUNCTION/gi)].length,
      1,
      "the migration grants execute to something else"
    );
  });
});
