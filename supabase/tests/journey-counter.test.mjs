import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The journey counter (ticket #341, spec #249): a counter on the
// campaign row, advanced only by the database function the mover's
// client calls when it moves the party token — the caller must hold
// the party token or be a campaign GM. Reaching the setting's N
// resets the counter to 0 and returns the "prompt now" signal in the
// same statement; posting the prompt itself is #346. A later
// migration (#600) restates the advance function so the holder branch
// also respects the GM switch that stops players moving tokens
// (#387); the newest definition is the one that runs, so the holder
// check is asserted there.
const journeyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_journey_counter.sql")
  );
  assert.ok(files.length > 0, "no *_journey_counter.sql migration");
  assert.equal(
    files.length,
    1,
    "more than one *_journey_counter.sql migration"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, journeyFile()), "utf8");

// The newest CREATE OR REPLACE of advance_journey_counter across
// every migration, in filename (timestamp) order: a later restatement
// replaces the original, so its checks are the ones that run.
const newestAdvanceDefinition = () => {
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  const defining = files.filter((f) =>
    /CREATE OR REPLACE FUNCTION public\.advance_journey_counter\(/i.test(
      readFileSync(join(dir, f), "utf8")
    )
  );
  assert.ok(defining.length > 0, "no migration defines advance_journey_counter");
  const newest = defining[defining.length - 1];
  const sql = readFileSync(join(dir, newest), "utf8");
  const start = sql.search(
    /CREATE OR REPLACE FUNCTION public\.advance_journey_counter\(/i
  );
  return { file: newest, sql: sql.slice(start) };
};

describe("journey counter migration (#341)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp than the token movement switch", () => {
    assert.match(journeyFile(), /^\d{14}_journey_counter\.sql$/);
    const stamp = journeyFile().slice(0, 14);
    assert.ok(
      stamp > "20261221000000",
      "the journey counter must sort after the 20261221000000 token movement switch"
    );
  });

  it("puts the counter on the campaign row, never negative", () => {
    const sql = text();
    assert.ok(
      /ALTER TABLE public\.campaigns[\s\S]*?ADD COLUMN IF NOT EXISTS journey_counter integer NOT NULL DEFAULT 0/i.test(
        sql
      ),
      "campaigns gain no journey counter defaulting to 0"
    );
    assert.ok(
      /CHECK \(journey_counter >= 0\)/i.test(sql),
      "the journey counter can go negative"
    );
  });

  it("lets only the party token holder (still a member, and only while players may move tokens) or a campaign GM advance it, in the newest definition", () => {
    const { file, sql } = newestAdvanceDefinition();
    assert.ok(
      file > journeyFile(),
      "the newest advance_journey_counter definition must come from a migration after the original journey counter one"
    );
    assert.ok(
      /private\.is_campaign_gm\(p_campaign_id\)\s+OR\s*\(\s*private\.players_can_move_tokens\(p_campaign_id\)\s+AND EXISTS\s*\([\s\S]*?t\.kind = 'party'[\s\S]*?t\.holder_id = caller[\s\S]*?private\.is_campaign_member_as\(p_campaign_id, caller\)/i.test(
        sql
      ),
      "the newest advance function does not gate the holder branch on players_can_move_tokens, or does not check GM-or-holder membership"
    );
    assert.ok(
      !/is_world_gm/i.test(sql),
      "journey counter rules must never pass for a GM of another campaign on the same world"
    );
  });

  it("resets to zero and signals 'prompt now' at N in one update", () => {
    const sql = text();
    assert.ok(
      /UPDATE public\.campaigns[\s\S]*?WHEN p_steps > 0 AND journey_counter \+ p_steps >= p_hexes THEN 0[\s\S]*?RETURN 'prompt now'/i.test(
        sql
      ),
      "reaching N does not reset the counter and signal in the one statement"
    );
  });

  it("refuses any other signed-in write to the counter", () => {
    const sql = text();
    assert.ok(
      /journey_counter\s+IS DISTINCT FROM OLD\.journey_counter[\s\S]*?app\.advance_journey_counter/i.test(
        sql
      ),
      "a direct counter write outside the function is not refused"
    );
    assert.ok(
      /BEFORE UPDATE ON public\.campaigns/i.test(sql),
      "no trigger guards the journey counter"
    );
    assert.ok(
      /REVOKE EXECUTE ON FUNCTION public\.advance_journey_counter\(uuid, integer, integer\) FROM PUBLIC, anon;\s*GRANT EXECUTE ON FUNCTION public\.advance_journey_counter\(uuid, integer, integer\) TO authenticated/i.test(
        sql
      ),
      "only authenticated callers may call the advance function (PUBLIC/anon revoked first)"
    );
  });
});
