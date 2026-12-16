import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// NPC tokens (ticket #343, spec #249): a player reads an NPC's token only
// when both its location and the NPC are shared with players, and an NPC
// stands on a location at most once per campaign. The rule lives in row
// level security on the token's own campaign, in a new migration that
// replaces the token select policy from #335 rather than editing it.
const visibilityFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_npc_token_visibility.sql")
  );
  assert.ok(files.length > 0, "no *_npc_token_visibility.sql migration");
  assert.equal(
    files.length,
    1,
    "more than one *_npc_token_visibility.sql migration"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, visibilityFile()), "utf8");

describe("NPC token visibility migration (#343)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp than the tokens table", () => {
    assert.match(visibilityFile(), /^\d{14}_npc_token_visibility\.sql$/);
    const stamp = visibilityFile().slice(0, 14);
    assert.ok(
      stamp > "20261215000000",
      "the NPC token rules must sort after the 20261215000000 tokens table they replace the select policy of"
    );
  });

  it("shows a player an NPC token only when the NPC is shared with players", () => {
    const sql = text();
    assert.ok(
      /DROP POLICY IF EXISTS "tokens_select_gm_or_shared_member" ON public\.tokens/i.test(
        sql
      ),
      "the #335 select policy is not replaced"
    );
    assert.ok(
      /CREATE POLICY "tokens_select_gm_or_shared_member" ON public\.tokens[\s\S]*?FOR SELECT TO authenticated[\s\S]*?private\.is_campaign_gm\(campaign_id\)[\s\S]*?private\.is_campaign_member\(campaign_id\)[\s\S]*?shared_with_players/i.test(
        sql
      ),
      "the replacement policy does not keep the campaign GM and shared-location reading"
    );
    assert.ok(
      /world_npcs[\s\S]*?shared_with_players/i.test(sql),
      "an NPC token's reading does not check the NPC's sharing with players"
    );
    assert.ok(
      !/is_world_gm/i.test(sql),
      "NPC token rules must never pass for a GM of another campaign on the same world"
    );
  });

  it("keeps at most one token per NPC per location per campaign", () => {
    const sql = text();
    assert.ok(
      /CREATE UNIQUE INDEX[\s\S]*?ON public\.tokens\s*\(\s*campaign_id,\s*location_id,\s*npc_id\s*\)[\s\S]*?WHERE npc_id IS NOT NULL/i.test(
        sql
      ),
      "an NPC can take a second token on the same location in the same campaign"
    );
  });

  it("never edits the tokens migration it supersedes", () => {
    const tokens = readFileSync(
      join(dir, "20261215000000_tokens.sql"),
      "utf8"
    );
    assert.ok(
      /CREATE POLICY "tokens_select_gm_or_shared_member" ON public\.tokens[\s\S]*?l\.shared_with_players/i.test(
        tokens
      ),
      "the #335 tokens migration was edited instead of superseded"
    );
    const policyStart = tokens.search(
      /CREATE POLICY "tokens_select_gm_or_shared_member"/i
    );
    const policyEnd = tokens.indexOf(";", policyStart);
    assert.ok(
      policyStart >= 0 && policyEnd > policyStart,
      "the #335 select policy is not found"
    );
    assert.ok(
      !/world_npcs/i.test(tokens.slice(policyStart, policyEnd)),
      "the #335 select policy gained the NPC sharing rule in place"
    );
  });
});
