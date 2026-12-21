import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The party token holder (ticket #344, spec #249): a campaign GM assigns
// the party token to a campaign member, hands it to another member, or
// takes it back. The holder — and only the holder, besides GMs — moves
// it, by changing only its cell on a location shared with players. The
// checks name the token's own campaign and the holder themself, never
// the world GM helper, so a world can be linked to several campaigns
// without another campaign's GM or holder getting anything here.
const holderFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_token_party_holder.sql")
  );
  assert.ok(files.length > 0, "no *_token_party_holder.sql migration");
  assert.equal(
    files.length,
    1,
    "more than one *_token_party_holder.sql migration"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, holderFile()), "utf8");

const fnBody = (sql, name) => {
  const start = sql.indexOf(`FUNCTION private.${name}`);
  assert.ok(start >= 0, `no ${name} function`);
  const next = sql.indexOf("CREATE OR REPLACE FUNCTION", start + 1);
  const ddl = sql.indexOf("DROP TRIGGER", start);
  const end = [next, ddl].filter((i) => i >= 0).sort((a, b) => a - b)[0];
  return sql.slice(start, end);
};

describe("token party holder migration (#344)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp than the party token rule", () => {
    assert.match(holderFile(), /^\d{14}_token_party_holder\.sql$/);
    const stamp = holderFile().slice(0, 14);
    assert.ok(
      stamp > "20261219000000",
      "the party token holder rule must sort after the 20261219000000 party token rule"
    );
  });

  it("lets only the holder move the party token, as a campaign member, on a location shared with players", () => {
    const sql = text();
    assert.ok(
      /CREATE POLICY "tokens_update_party_holder" ON public\.tokens[\s\S]*?FOR UPDATE TO authenticated[\s\S]*?USING \([\s\S]*?private\.is_campaign_member\(campaign_id\)[\s\S]*?kind = 'party'[\s\S]*?holder_id = \(select auth\.uid\(\)\)[\s\S]*?private\.is_token_shared_with_players\(campaign_id, location_id, npc_id\)[\s\S]*?WITH CHECK \([\s\S]*?private\.is_campaign_member\(campaign_id\)[\s\S]*?kind = 'party'[\s\S]*?holder_id = \(select auth\.uid\(\)\)[\s\S]*?private\.is_token_shared_with_players\(campaign_id, location_id, npc_id\)/i.test(
        sql
      ),
      "only the holder can move the party token, and only as a member on a shared location"
    );
  });

  it("refuses a party token whose holder is not a member of its campaign", () => {
    const body = fnBody(text(), "enforce_token_placement");
    assert.ok(
      /NEW\.kind = 'party'[\s\S]*?NEW\.holder_id IS NOT NULL[\s\S]*?private\.is_campaign_member_as\(NEW\.campaign_id, NEW\.holder_id\)/i.test(
        body
      ),
      "a party token can be held by someone outside its campaign"
    );
    // The check fires only when the holder is written (insert, or an
    // update changing holder_id): a GM move that leaves a stale
    // ex-member holder untouched must pass, or the token wedges.
    assert.ok(
      /TG_OP = 'INSERT'[\s\S]*?NEW\.holder_id IS DISTINCT FROM OLD\.holder_id/i.test(
        body
      ),
      "the holder check must be gated on the holder being written"
    );
    assert.ok(
      !/is_world_gm/i.test(text()),
      "party holder rules must never pass for a GM of another campaign on the same world"
    );
  });

  it("leaves the holder's move cell-only through the #338 guard, so the holder column and location never change", () => {
    // This migration restates no cell guard: the #338 guard already
    // refuses a non-GM update changing anything but the cell, and the
    // holder policy above pins the holder to the caller in both
    // USING and WITH CHECK, so the holder cannot hand the token on
    // or take it back either.
    const guardFile = readdirSync(dir).find((f) =>
      f.endsWith("_token_player_policies.sql")
    );
    assert.ok(guardFile, "no *_token_player_policies.sql migration");
    const body = fnBody(
      readFileSync(join(dir, guardFile), "utf8"),
      "enforce_token_player_cell_only"
    );
    for (const column of ["location_id", "holder_id"]) {
      assert.ok(
        new RegExp(
          `NEW\\.${column}\\s+IS DISTINCT FROM OLD\\.${column}`,
          "i"
        ).test(body),
        `a player's update can still change the token's ${column}`
      );
    }
  });

  it("gives the holder no delete policy, so only GMs remove the party token", () => {
    assert.ok(
      !/CREATE POLICY "tokens_delete_party_holder/i.test(text()),
      "the holder gained a delete policy on tokens"
    );
    assert.ok(
      !/FOR DELETE\b/i.test(text()),
      "this migration grants any caller a delete policy on tokens"
    );
  });
});
