import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The party token, GM side (ticket #339, spec #249): a campaign holds
// at most one party token. The GM-only rules are already row level
// security from #335 (players gained only character-token policies in
// #338), so this migration adds just the one-per-campaign index, in a
// new file rather than by editing an applied one.
const partyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_party_token.sql")
  );
  assert.ok(files.length > 0, "no *_party_token.sql migration");
  assert.equal(
    files.length,
    1,
    "more than one *_party_token.sql migration"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, partyFile()), "utf8");

describe("party token migration (#339)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp than the player token policies", () => {
    assert.match(partyFile(), /^\d{14}_party_token\.sql$/);
    const stamp = partyFile().slice(0, 14);
    assert.ok(
      stamp > "20261218000000",
      "the party token rule must sort after the 20261218000000 player token policies"
    );
  });

  it("keeps at most one party token per campaign", () => {
    const sql = text();
    assert.ok(
      /CREATE UNIQUE INDEX[\s\S]*?ON public\.tokens\s*\(\s*campaign_id\s*\)[\s\S]*?WHERE kind = 'party'/i.test(
        sql
      ),
      "a campaign can take a second party token"
    );
  });

  it("grants no player a party-token policy of its own", () => {
    const sql = text();
    assert.ok(
      !/CREATE POLICY/i.test(sql),
      "the party token migration adds a policy instead of leaving the GM policies from #335 in charge"
    );
    assert.ok(
      !/is_world_gm/i.test(sql),
      "party token rules must never pass for a GM of another campaign on the same world"
    );
  });
});
