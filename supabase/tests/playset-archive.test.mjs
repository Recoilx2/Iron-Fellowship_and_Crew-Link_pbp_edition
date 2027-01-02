import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// An adventure a campaign uses can't be deleted, and can be archived
// (#830, spec #708): playsets gain a nullable archived_at, the
// worlds.playset_id foreign key becomes restrictive so deleting a
// named adventure is refused while deleting an unnamed one cascades
// as today, a creator-only count function says how many campaign
// worlds use an adventure, and the start function refuses an archived
// adventure. This static test pins the column, the restrictive key,
// the count function's security settings and the archived refusal;
// the live test (playsetArchive.live.test.ts) proves the behaviour
// against a real database.
const FILE = "20270301050000_playset_archive.sql";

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

describe("playset archive migration (#830)", () => {
  it("is the agreed file and sorts after the shared migration it builds on (#828)", () => {
    assert.match(FILE, /^\d{14}_playset_archive\.sql$/);
    assert.ok(
      FILE.slice(0, 14) > "20270301040000",
      `${FILE} would run before the start function it replaces`
    );
  });

  it("adds a nullable archived time to playsets, set and cleared under the existing creator-only update rule", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE public\.playsets\s+ADD COLUMN IF NOT EXISTS archived_at timestamptz;/i,
      "playsets.archived_at is not added as a nullable timestamptz"
    );
    // No row rule changes: the creator-only update rule already
    // governs setting and clearing the time.
    assert.equal(
      [...sql.matchAll(/CREATE POLICY/gi)].length,
      0,
      "the migration changes a row rule"
    );
  });

  it("makes a world's adventure link block deleting the adventure it names", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE public\.worlds\s+DROP CONSTRAINT IF EXISTS worlds_playset_id_fkey;/i,
      "the previous world playset link constraint is not dropped first"
    );
    assert.match(
      sql,
      /ALTER TABLE public\.worlds\s+ADD CONSTRAINT worlds_playset_id_fkey\s+FOREIGN KEY \(playset_id\)\s+REFERENCES public\.playsets \(id\)\s+ON DELETE RESTRICT;/i,
      "the world playset link does not block deleting its adventure"
    );
  });

  it("counts a playset's campaign worlds for its creator only, as a signed-in-only security definer", () => {
    const sql = text();
    const section = functionSection(
      sql,
      "public.count_playset_campaign_worlds"
    );
    assert.match(
      section,
      /\(pid text\)\s+RETURNS integer/i,
      "the count function does not return an integer for a playset id"
    );
    assert.match(
      section,
      /SECURITY DEFINER\s+SET search_path = ''/i,
      "the count function is not a definer with a pinned empty search_path"
    );
    // The caller check: signed in, and the adventure's creator.
    assert.match(
      section,
      /RAISE EXCEPTION 'must be signed in to count a playset''s campaigns'\s+USING ERRCODE = '42501'/i,
      "signed-out callers are not refused by the count function"
    );
    assert.match(
      section,
      /IF playset_creator IS DISTINCT FROM caller THEN\s+RAISE EXCEPTION[^;]*USING ERRCODE = '42501';/i,
      "anyone but the adventure's creator is not refused by the count function"
    );
    // The count itself: the worlds naming the adventure.
    assert.match(
      section,
      /RETURN \(SELECT count\(\*\)::integer FROM public\.worlds w\s+WHERE w\.playset_id = pid\);/i,
      "the count function does not count the worlds naming the adventure"
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.count_playset_campaign_worlds\(text\) FROM PUBLIC, anon/i,
      "signed-out callers are not revoked from the count function"
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.count_playset_campaign_worlds\(text\) TO authenticated/i,
      "signed-in callers are not granted the count function"
    );
  });

  it("refuses starting a campaign from an archived adventure, before any campaign exists, keeping the earlier refusals", () => {
    const sql = text();
    const section = functionSection(sql, "public.start_campaign_from_playset");
    // The reads from #812 and #828 are kept whole beside the
    // archived time.
    assert.match(
      section,
      /SELECT p\.introduction, p\.content_filter, p\.use_setting_truths\s+INTO playset_introduction, playset_content_filter, playset_use_setting_truths\s+FROM public\.playsets p\s+WHERE p\.id = pid/i,
      "the start function no longer reads the adventure's introduction and filter"
    );
    assert.match(
      section,
      /SELECT p\.creator, p\.shared, p\.archived_at\s+INTO playset_creator, playset_shared, playset_archived_at\s+FROM public\.playsets p\s+WHERE p\.id = pid/i,
      "the start function does not read the adventure's creator, switch and archived time"
    );
    assert.match(
      section,
      /IF NOT \(playset_creator = caller OR playset_shared\) THEN\s+RAISE EXCEPTION[^;]*USING ERRCODE = '42501';/i,
      "the start function's creator-or-shared refusal (#828) is gone"
    );
    assert.match(
      section,
      /IF playset_archived_at IS NOT NULL THEN\s+RAISE EXCEPTION 'an archived playset cannot start a campaign'\s+USING ERRCODE = '23514';/i,
      "an archived adventure is not refused with 23514"
    );
    // Both refusals come before the campaign is created.
    const archivedRefusal = section.indexOf("playset_archived_at IS NOT NULL");
    const create = section.indexOf("public.create_campaign(cname, ctype, cruleset)");
    assert.ok(
      create > archivedRefusal,
      "the start function creates the campaign before it refuses an archived adventure"
    );
  });

  it("keeps the start function's signature, step list, adventure link and grants", () => {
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
      /FOR step IN SELECT s\.function_name FROM private\.playset_copy_steps s\s+ORDER BY s\.position\s+LOOP[\s\S]*?EXECUTE format\('SELECT private\.%I\(\$1, \$2\)', step\.function_name\)\s+USING pid, new_world_id/i,
      "the start function no longer walks the step list in position order"
    );
    assert.match(
      section,
      /INSERT INTO public\.worlds \(setting_key, name, introduction, owner_ids, playset_id, show_truths\)/i,
      "the started world no longer carries the adventure link and truths switch"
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
    // Exactly the two public functions of this ticket are granted,
    // to signed-in callers only.
    assert.equal(
      [...sql.matchAll(/GRANT EXECUTE ON FUNCTION/gi)].length,
      2,
      "the migration grants execute to something else"
    );
  });
});
