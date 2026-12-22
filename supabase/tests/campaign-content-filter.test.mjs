import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Campaign content filter (ticket #374, spec #250): one jsonb column on
// campaigns holding the filter (a preset id and rule lines, empty by
// default) that hides matching assets from pickers. It takes the
// campaign row's rules: members read it, members update it, outsiders
// read nothing.
const filterFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_campaign_content_filter.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_campaign_content_filter.sql migration (#374)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, filterFile()), "utf8");

describe("campaign content filter migration (#374)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(filterFile(), /^\d{14}_campaign_content_filter\.sql$/);
  });

  it("sorts after the playset plot steps migration", () => {
    const stamp = filterFile().slice(0, 14);
    assert.ok(
      stamp > "20270105000000",
      `${filterFile()} would run before an already-applied migration`
    );
  });

  it("adds content_filter as an object column on campaigns, empty by default", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.campaigns[\s\S]*?ADD COLUMN IF NOT EXISTS\s+content_filter\s+jsonb\s+NOT NULL\s+DEFAULT\s+'\{\}'::jsonb/i,
      "campaigns gains no empty-by-default content_filter object column"
    );
  });

  it("keeps the campaign row's read and write rules instead of restating policies", () => {
    const sql = text();
    assert.ok(
      !/CREATE POLICY|DROP POLICY/i.test(sql),
      "content_filter must inherit the campaigns policies, not restate them"
    );
    const campaigns = readFileSync(
      join(dir, "20261112134000_campaigns.sql"),
      "utf8"
    );
    assert.match(
      campaigns,
      /campaigns_select_members[\s\S]*?private\.is_campaign_member\(id\)/i,
      "campaign members do not read campaign rows (content_filter included)"
    );
    assert.match(
      campaigns,
      /campaigns_update_members[\s\S]*?private\.is_campaign_member\(id\)/i,
      "non-members can write campaign rows (content_filter included)"
    );
  });
});
