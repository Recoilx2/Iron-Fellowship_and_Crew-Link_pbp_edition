import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The GM token movement switch (ticket #387, spec #249): a per-campaign
// players_move_tokens switch, on by default, that only campaign GMs
// change. While it is off, the player and party-holder policies from
// #338 and #344 refuse every player placement and move, while the GM
// policies from #335 are untouched, so GMs move everything either way.
const switchFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_token_movement_switch.sql")
  );
  assert.ok(files.length > 0, "no *_token_movement_switch.sql migration");
  assert.equal(
    files.length,
    1,
    "more than one *_token_movement_switch.sql migration"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, switchFile()), "utf8");

describe("token movement switch migration (#387)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp than the party holder rule", () => {
    assert.match(switchFile(), /^\d{14}_token_movement_switch\.sql$/);
    const stamp = switchFile().slice(0, 14);
    assert.ok(
      stamp > "20261220000000",
      "the token movement switch must sort after the 20261220000000 party holder rule"
    );
  });

  it("adds players_move_tokens to campaigns, on by default", () => {
    assert.ok(
      /ALTER TABLE public\.campaigns[\s\S]*?ADD COLUMN IF NOT EXISTS players_move_tokens boolean NOT NULL DEFAULT true/i.test(
        text()
      ),
      "campaigns gain no players_move_tokens switch on by default"
    );
  });

  it("gates the player placement policy on the switch being on", () => {
    assert.ok(
      /CREATE POLICY "tokens_insert_player_own" ON public\.tokens[\s\S]*?FOR INSERT TO authenticated WITH CHECK \([\s\S]*?private\.players_can_move_tokens\(campaign_id\)/i.test(
        text()
      ),
      "a player can place their own token while the switch is off"
    );
  });

  it("gates the player move policy on the switch being on in both USING and WITH CHECK", () => {
    assert.ok(
      /CREATE POLICY "tokens_update_player_own" ON public\.tokens[\s\S]*?FOR UPDATE TO authenticated[\s\S]*?USING \([\s\S]*?private\.players_can_move_tokens\(campaign_id\)[\s\S]*?WITH CHECK \([\s\S]*?private\.players_can_move_tokens\(campaign_id\)/i.test(
        text()
      ),
      "a player can move their own token while the switch is off"
    );
  });

  it("gates the party holder move policy on the switch being on in both USING and WITH CHECK", () => {
    assert.ok(
      /CREATE POLICY "tokens_update_party_holder" ON public\.tokens[\s\S]*?FOR UPDATE TO authenticated[\s\S]*?USING \([\s\S]*?private\.players_can_move_tokens\(campaign_id\)[\s\S]*?WITH CHECK \([\s\S]*?private\.players_can_move_tokens\(campaign_id\)/i.test(
        text()
      ),
      "the party token holder can move the party token while the switch is off"
    );
  });

  it("leaves the GM policies alone, so GMs move any token either way", () => {
    const sql = text();
    for (const policy of [
      "tokens_insert_gm",
      "tokens_update_gm",
      "tokens_delete_gm",
    ]) {
      assert.ok(
        !new RegExp(`CREATE POLICY "${policy}"`, "i").test(sql),
        `the switch migration restates the GM policy ${policy}, putting the switch on GMs too`
      );
    }
  });

  it("lets only campaign GMs change the switch", () => {
    const sql = text();
    assert.ok(
      /players_move_tokens\s+IS DISTINCT FROM OLD\.players_move_tokens[\s\S]*?private\.is_campaign_gm\(OLD\.id\)/i.test(
        sql
      ),
      "a non-GM can change players_move_tokens"
    );
    assert.ok(
      /BEFORE UPDATE ON public\.campaigns/i.test(sql),
      "no trigger guards the token movement switch"
    );
    assert.ok(
      !/is_world_gm/i.test(sql),
      "token movement switch rules must never pass for a GM of another campaign on the same world"
    );
  });
});
