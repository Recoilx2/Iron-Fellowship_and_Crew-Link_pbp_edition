import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Live token changes (ticket #337, spec #249): a token change reaches
// the campaign-shared locations topic only when a player may read that
// token (its location shared, and its NPC shared too), and the
// campaign-gm locations topic otherwise. Routing follows the tokens
// read rule from #335/#343. The topic family is the existing locations
// family, so membership removal already refreshes it.
const broadcastsFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_token_broadcasts.sql")
  );
  assert.ok(files.length > 0, "no *_token_broadcasts.sql migration");
  assert.equal(
    files.length,
    1,
    "more than one *_token_broadcasts.sql migration"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, broadcastsFile()), "utf8");

const fnBody = (sql, name) => {
  const start = sql.indexOf(`FUNCTION private.${name}`);
  assert.ok(start >= 0, `no ${name} function`);
  const next = sql.indexOf("CREATE OR REPLACE FUNCTION", start + 1);
  const ddl = sql.indexOf("DROP TRIGGER", start);
  const end = [next, ddl].filter((i) => i >= 0).sort((a, b) => a - b)[0];
  return sql.slice(start, end);
};

describe("token broadcasts migration (#337)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp than the NPC token rules", () => {
    assert.match(broadcastsFile(), /^\d{14}_token_broadcasts\.sql$/);
    const stamp = broadcastsFile().slice(0, 14);
    assert.ok(
      stamp > "20261216000000",
      "the token broadcasts must sort after the 20261216000000 NPC token visibility rules"
    );
  });

  it("broadcasts token changes from a SECURITY DEFINER trigger on the locations topics", () => {
    const sql = text();
    assert.ok(
      /CREATE TRIGGER realtime_broadcast_tokens\s+AFTER INSERT OR UPDATE OR DELETE ON public\.tokens/i.test(
        sql
      ),
      "no broadcast trigger on tokens"
    );
    const body = fnBody(sql, "broadcast_token_change");
    assert.ok(/SECURITY DEFINER/i.test(body), "the token trigger is not a definer");
    assert.ok(
      /SET search_path = ''/i.test(body),
      "the token trigger does not pin an empty search_path"
    );
    assert.ok(
      body.includes("'campaign-shared:'") && body.includes(":locations"),
      "visible tokens never reach the shared locations topic"
    );
    assert.ok(
      body.includes("'campaign-gm:'"),
      "hidden tokens never reach the GM locations topic"
    );
    assert.ok(
      !body.includes(":tokens"),
      "tokens publish on their own topic family instead of reusing locations"
    );
  });

  it("routes by the tokens read rule: the location and any NPC must be shared with players", () => {
    const body = fnBody(text(), "is_token_shared_with_players");
    assert.ok(
      /world_locations[\s\S]*?shared_with_players/i.test(body),
      "routing does not check the location's sharing"
    );
    assert.ok(
      /world_npcs[\s\S]*?shared_with_players/i.test(body),
      "routing does not check the NPC's sharing"
    );
    assert.ok(
      !/is_world_gm/i.test(body),
      "token routing must never key on the world GM helper"
    );
  });

  it("tells shared listeners to drop a token that stops being readable, and keeps hidden rows GM-only", () => {
    const body = fnBody(text(), "broadcast_token_change");
    assert.ok(
      /broadcast_realtime_key_delete\(\s*'campaign-shared:'[\s\S]{0,120}'id'/i.test(
        body
      ),
      "a token that stops being readable never sends a key delete to the shared topic"
    );
    assert.ok(
      /broadcast_realtime_key_delete\(\s*'campaign-gm:'/i.test(body),
      "a deleted token never sends a key-only delete to the GM topic"
    );
  });

  it("publishes token changes as refresh signals carrying the token id, because full-record broadcasts never arrived in CI", () => {
    const sql = text();
    const body = fnBody(sql, "broadcast_token_change");
    assert.ok(
      /broadcast_realtime_refresh\(\s*'campaign-shared:'[\s\S]{0,160}'id', NEW\.id/i.test(
        body
      ),
      "a readable token never refreshes the shared topic with its id"
    );
    assert.ok(
      /broadcast_realtime_refresh\(\s*'campaign-gm:'[\s\S]{0,160}'id', NEW\.id/i.test(
        body
      ),
      "a hidden token never refreshes the GM topic with its id"
    );
    assert.ok(
      !/broadcast_changes\(/i.test(sql),
      "token changes still go through broadcast_changes, which dropped them silently in CI"
    );
    assert.ok(
      !/realtime\.send\(/i.test(sql),
      "token changes still send record payloads by hand"
    );
  });

  it("never publishes a hidden location's or NPC's id on the shared topic when it is deleted, and refreshes id-free", () => {
    const body = fnBody(text(), "broadcast_token_visibility_change");
    assert.ok(
      /TG_OP = 'DELETE'[\s\S]{0,300}NOT OLD\.shared_with_players/.test(body),
      "deleting a hidden location or NPC still refreshes the shared topic"
    );
    assert.ok(
      !body.includes("'location_id'") && !body.includes("'npc_id'"),
      "the visibility refresh still carries a location or NPC id on the shared topic"
    );
    assert.ok(
      !body.includes("changed_row.id"),
      "the visibility refresh still names the changed row's id"
    );
  });

  it("makes the tokens select policy call the same helper the routing uses, so the read rule cannot drift", () => {
    const sql = text();
    assert.ok(
      /CREATE POLICY "tokens_select_gm_or_shared_member" ON public\.tokens[\s\S]*?private\.is_token_shared_with_players\(campaign_id, location_id, npc_id\)/i.test(
        sql
      ),
      "the tokens select policy does not call is_token_shared_with_players"
    );
  });

  it("refreshes the shared locations topic when a location or NPC starts or stops being shared, so listening players drop or regain its tokens", () => {
    const sql = text();
    assert.ok(
      /CREATE TRIGGER realtime_broadcast_token_visibility_on_locations\s+AFTER UPDATE OF shared_with_players OR DELETE ON public\.world_locations/i.test(
        sql
      ),
      "no token visibility trigger on world_locations"
    );
    assert.ok(
      /CREATE TRIGGER realtime_broadcast_token_visibility_on_npcs\s+AFTER UPDATE OF shared_with_players OR DELETE ON public\.world_npcs/i.test(
        sql
      ),
      "no token visibility trigger on world_npcs"
    );
    const body = fnBody(sql, "broadcast_token_visibility_change");
    assert.ok(
      body.includes("broadcast_realtime_refresh("),
      "a sharing change never refreshes token listeners"
    );
    assert.ok(
      body.includes("'campaign-shared:'") && body.includes(":locations"),
      "a sharing change never refreshes the shared locations topic"
    );
  });
});
