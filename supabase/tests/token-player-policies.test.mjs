import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Player token policies (ticket #338, spec #249): a campaign player
// places and moves only their own character's token, on a location
// shared with players, changing only its cell. GMs keep the write
// policies from #335, including removing tokens, which players never
// gain. The checks name the token's own campaign and character owner:
// a world can be linked to several campaigns, so the world GM helper
// must never pass here.
const policiesFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_token_player_policies.sql")
  );
  assert.ok(files.length > 0, "no *_token_player_policies.sql migration");
  assert.equal(
    files.length,
    1,
    "more than one *_token_player_policies.sql migration"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, policiesFile()), "utf8");

const fnBody = (sql, name) => {
  const start = sql.indexOf(`FUNCTION private.${name}`);
  assert.ok(start >= 0, `no ${name} function`);
  const next = sql.indexOf("CREATE OR REPLACE FUNCTION", start + 1);
  const ddl = sql.indexOf("DROP TRIGGER", start);
  const end = [next, ddl].filter((i) => i >= 0).sort((a, b) => a - b)[0];
  return sql.slice(start, end);
};

describe("token player policies migration (#338)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp than the token broadcasts", () => {
    assert.match(policiesFile(), /^\d{14}_token_player_policies\.sql$/);
    const stamp = policiesFile().slice(0, 14);
    assert.ok(
      stamp > "20261217000000",
      "the player token policies must sort after the 20261217000000 token broadcasts"
    );
  });

  it("lets a campaign member place only their own character's token on a shared location", () => {
    const sql = text();
    assert.ok(
      /CREATE POLICY "tokens_insert_player_own" ON public\.tokens[\s\S]*?FOR INSERT TO authenticated[\s\S]*?private\.is_campaign_member\(campaign_id\)[\s\S]*?kind = 'character'[\s\S]*?private\.is_own_character_in_campaign\(character_id, campaign_id\)[\s\S]*?private\.is_token_shared_with_players\(campaign_id, location_id, npc_id\)/i.test(
        sql
      ),
      "players cannot place only their own shared character tokens"
    );
  });

  it("lets a campaign member move only their own character's token on a shared location", () => {
    const sql = text();
    assert.ok(
      /CREATE POLICY "tokens_update_player_own" ON public\.tokens[\s\S]*?FOR UPDATE TO authenticated[\s\S]*?USING \([\s\S]*?private\.is_campaign_member\(campaign_id\)[\s\S]*?private\.is_own_character_in_campaign\(character_id, campaign_id\)[\s\S]*?private\.is_token_shared_with_players\(campaign_id, location_id, npc_id\)[\s\S]*?WITH CHECK \([\s\S]*?private\.is_own_character_in_campaign\(character_id, campaign_id\)[\s\S]*?private\.is_token_shared_with_players\(campaign_id, location_id, npc_id\)/i.test(
        sql
      ),
      "players cannot move only their own shared character tokens"
    );
  });

  it("gives players no delete policy, so only GMs remove tokens", () => {
    const sql = text();
    assert.ok(
      !/CREATE POLICY "tokens_delete_player/i.test(sql),
      "players gained a delete policy on tokens"
    );
    assert.ok(
      !/FOR DELETE\b/i.test(sql),
      "this migration grants any caller a delete policy on tokens"
    );
  });

  it("checks character ownership for the token's own campaign through a SECURITY DEFINER helper reusing the character owner check", () => {
    const body = fnBody(text(), "is_own_character_in_campaign");
    assert.ok(/SECURITY DEFINER/i.test(body), "the owner helper is not a definer");
    assert.ok(
      /SET search_path = ''/i.test(body),
      "the owner helper does not pin an empty search_path"
    );
    assert.ok(
      /private\.is_character_owner\(p_character_id\)/i.test(body),
      "the owner helper does not reuse the character owner check"
    );
    assert.ok(
      /campaign_id\s*=\s*p_campaign_id/i.test(body),
      "the owner helper does not tie the character to the token's campaign"
    );
    assert.ok(
      !/is_world_gm/i.test(text()),
      "token player rules must never pass for a GM of another campaign on the same world"
    );
  });

  it("refuses a non-GM update that changes anything but the cell", () => {
    const sql = text();
    assert.ok(
      /CREATE TRIGGER tokens_guard_player_cell_only[\s\S]*?BEFORE UPDATE ON public\.tokens/i.test(
        sql
      ),
      "no trigger guards a player's token update to the cell"
    );
    const body = fnBody(sql, "enforce_token_player_cell_only");
    for (const column of [
      "campaign_id",
      "location_id",
      "kind",
      "character_id",
      "npc_id",
      "holder_id",
    ]) {
      assert.ok(
        new RegExp(
          `NEW\\.${column}\\s+IS DISTINCT FROM OLD\\.${column}`,
          "i"
        ).test(body),
        `a player's update can still change the token's ${column}`
      );
    }
    assert.ok(
      /private\.is_campaign_gm\(OLD\.campaign_id\)[\s\S]*?private\.is_campaign_gm\(NEW\.campaign_id\)/i.test(
        body
      ),
      "the cell guard does not require a GM of both the old and new campaign to bypass it"
    );
  });
});
