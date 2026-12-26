import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// World introduction (ticket #368, spec #250): one nullable free-text
// column on worlds holding Markdown for everyone in a linked campaign.
// It takes the world row's rules: viewers (owners and linked-campaign
// members) read it, world GMs write it, outsiders read nothing.
const introductionFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_world_introduction.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_world_introduction.sql migration (#368)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, introductionFile()), "utf8");

describe("world introduction migration (#368)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(introductionFile(), /^\d{14}_world_introduction\.sql$/);
  });

  it("sorts after the latest applied migration chain", () => {
    const stamp = introductionFile().slice(0, 14);
    assert.ok(
      stamp > "20261226000000",
      `${introductionFile()} would run before an already-applied migration`
    );
  });

  it("adds introduction as a nullable text column on worlds", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.worlds[\s\S]*?ADD COLUMN IF NOT EXISTS\s+introduction\s+text\s+NULL/i,
      "worlds gains no nullable introduction column"
    );
  });

  it("keeps the world row's read and write rules instead of restating policies", () => {
    const sql = text();
    assert.ok(
      !/CREATE POLICY|DROP POLICY/i.test(sql),
      "introduction must inherit the worlds policies, not restate them"
    );
    const worlds = readFileSync(join(dir, "20261112136000_worlds.sql"), "utf8");
    assert.match(
      worlds,
      /worlds_select_viewers[\s\S]*?private\.is_world_viewer\(id\)/i,
      "linked-campaign members do not read world rows (introduction included)"
    );
    assert.match(
      worlds,
      /worlds_update_gm[\s\S]*?private\.is_world_gm\(id\)/i,
      "only world GMs write world rows (introduction included)"
    );
  });
});
