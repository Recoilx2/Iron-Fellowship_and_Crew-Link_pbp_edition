import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// World NPC voice (ticket #360, spec #250): one nullable free-text
// column on world_npcs recording how the NPC talks. It takes the
// table's existing rules like the other public columns: world GMs
// write it, and players read it only on NPCs shared with players.
const voiceFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_world_npc_voice.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_world_npc_voice.sql migration (#360)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, voiceFile()), "utf8");

describe("world NPC voice migration (#360)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(voiceFile(), /^\d{14}_world_npc_voice\.sql$/);
  });

  it("sorts after the latest applied migration chain", () => {
    const stamp = voiceFile().slice(0, 14);
    assert.ok(
      stamp > "20261225000000",
      `${voiceFile()} would run before an already-applied migration`
    );
  });

  it("adds voice as a nullable text column on world_npcs", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE\s+public\.world_npcs[\s\S]*?ADD COLUMN IF NOT EXISTS\s+voice\s+text\s+NULL/i,
      "world_npcs gains no nullable voice column"
    );
  });

  it("keeps the table's read and write rules instead of restating policies", () => {
    const sql = text();
    assert.ok(
      !/CREATE POLICY|DROP POLICY/i.test(sql),
      "voice must inherit the world_npcs policies, not restate them"
    );
    const worlds = readFileSync(join(dir, "20261112136000_worlds.sql"), "utf8");
    assert.match(
      worlds,
      /world_npcs_select_shared_or_gm[\s\S]*?shared_with_players AND private\.is_world_viewer/i,
      "players do not read shared NPC rows (voice included) as viewers"
    );
    assert.match(
      worlds,
      /world_npcs_update_gm[\s\S]*?private\.is_world_gm\(world_id\)/i,
      "only world GMs write NPC rows (voice included)"
    );
  });
});
