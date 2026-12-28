import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Where a ruleset is used (#728, part of spec #707): one creator-only
// database function reports the campaigns playing by a ruleset and the
// characters on it (and, given an asset id, the ones holding that
// asset), naming only what the caller can already read and counting the
// rest. It changes no row rule, so no policy appears in the file.
const usageFile = () => {
  const files = readdirSync(dir).filter((f) => f.endsWith("_ruleset_usage.sql"));
  assert.equal(files.length, 1, "expected one *_ruleset_usage.sql");
  return files[0];
};

const text = () => readFileSync(join(dir, usageFile()), "utf8");

describe("ruleset usage migration (#728)", () => {
  it("is named 20270120020000_ruleset_usage.sql and sorts after the helper and tables it reads", () => {
    assert.equal(usageFile(), "20270120020000_ruleset_usage.sql");
    const stamp = usageFile().slice(0, 14);
    for (const predecessor of [
      "20261208130000_campaign_ruleset.sql",
      "20261208140000_character_ruleset.sql",
      // The builder conversations migration, whose creator helper it reuses.
      "20261215120000_builder_conversations.sql",
      // The latest migration on prod when this ticket was written.
      "20270119000000_playset_proposal_apply_map_image.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${usageFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("takes a ruleset id and an optional asset id and returns one jsonb value", () => {
    assert.match(
      text(),
      /CREATE OR REPLACE FUNCTION public\.ruleset_usage\(\s*p_ruleset_id text,\s*p_asset_id text DEFAULT NULL\s*\)\s*RETURNS jsonb/i
    );
  });

  it("is SECURITY DEFINER with a fixed empty search_path", () => {
    assert.ok(
      /public\.ruleset_usage\([\s\S]*?SECURITY DEFINER\s+SET search_path = ''/i.test(
        text()
      ),
      "ruleset_usage is not SECURITY DEFINER with search_path pinned to ''"
    );
  });

  it("checks the creator from auth.uid() and refuses everyone else with 42501", () => {
    const sql = text();
    assert.match(sql, /v_uid uuid := \(select auth\.uid\(\)\)/i);
    assert.ok(
      /IF v_uid IS NULL OR NOT private\.is_ruleset_creator\(p_ruleset_id\) THEN\s+RAISE EXCEPTION[^;]*USING ERRCODE = '42501'/i.test(
        sql
      ),
      "a signed-out caller or anyone but the creator is not refused with 42501"
    );
  });

  it("revokes execute from PUBLIC and anon and grants it to signed-in users only", () => {
    const sql = text();
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.ruleset_usage\(text, text\) FROM PUBLIC, anon/i
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.ruleset_usage\(text, text\) TO authenticated/i
    );
    assert.ok(
      !/GRANT[^;]*ruleset_usage[^;]*\b(anon|PUBLIC)\b/i.test(sql),
      "the usage function is granted to anon or PUBLIC"
    );
  });

  it("names only the caller's campaigns and own characters, and counts the rest", () => {
    const sql = text();
    assert.ok(
      /campaign_members AS m\s+WHERE m\.campaign_id = c\.id AND m\.user_id = v_uid/i.test(
        sql
      ),
      "named campaigns are not limited to the caller's memberships"
    );
    assert.ok(
      /ch\.owner_id = v_uid/i.test(sql),
      "named characters are not limited to the caller's own"
    );
    assert.match(sql, /'other_count'/);
  });

  it("with an asset id, reads the characters' and campaigns' held assets", () => {
    const sql = text();
    assert.match(sql, /public\.campaign_assets AS a/i);
    assert.match(sql, /public\.character_assets AS a/i);
    assert.match(sql, /a\.datasworn_id = p_asset_id/i);
  });

  it("changes no row rule", () => {
    const sql = text();
    assert.ok(
      !/CREATE POLICY|DROP POLICY|ALTER POLICY|ENABLE ROW LEVEL SECURITY|DISABLE ROW LEVEL SECURITY/i.test(
        sql.replace(/^--.*$/gm, "")
      ),
      "the usage migration touches a row rule"
    );
  });
});
