import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Recording what an applied change replaced beside its proposal
// (#593): the replacement apply function marks the proposal applied
// and merges the call's before into the saved proposal in the same
// transaction, so an applied remove's card re-read after a reload
// still previews the removed object. It replaces the function from
// 20261215130000_ruleset_changes.sql, whose other guarantees (the
// creator check, the stale check, the row locks, the refusals) it
// keeps verbatim.
const proposalBeforeFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_proposal_before_on_apply.sql")
  );
  assert.equal(files.length, 1, "expected one *_proposal_before_on_apply.sql");
  return files[0];
};

const text = () => readFileSync(join(dir, proposalBeforeFile()), "utf8");

describe("proposal before on apply migration (#593)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the function and tables it builds on", () => {
    assert.match(
      proposalBeforeFile(),
      /^\d{14}_proposal_before_on_apply\.sql$/
    );
    const stamp = proposalBeforeFile().slice(0, 14);
    for (const predecessor of [
      "20261215120000_builder_conversations.sql",
      "20261215130000_ruleset_changes.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${proposalBeforeFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("replaces the apply function with its signature, security and search_path intact", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.apply_ruleset_change\([\s\S]*?p_proposal_message_id uuid DEFAULT NULL[\s\S]*?SECURITY DEFINER\s+SET search_path = ''/i
    );
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION public\.apply_ruleset_change\(text, jsonb, jsonb, jsonb, jsonb, jsonb, timestamptz, uuid, uuid\) FROM PUBLIC, anon/i
    );
    assert.match(
      sql,
      /GRANT EXECUTE ON FUNCTION public\.apply_ruleset_change\(text, jsonb, jsonb, jsonb, jsonb, jsonb, timestamptz, uuid, uuid\) TO authenticated/i
    );
  });

  it("marks the proposal applied and merges the call's before into its saved proposal", () => {
    const sql = text();
    assert.match(
      sql,
      /UPDATE public\.builder_messages AS m\s+SET proposal_state = 'applied',\s+proposal = CASE\s+WHEN jsonb_typeof\(m\.proposal\) = 'object'\s+THEN m\.proposal \|\| jsonb_build_object\('before', p_before\)\s+ELSE m\.proposal\s+END\s+WHERE m\.id = p_proposal_message_id/i,
      "marking a proposal applied does not record the call's before beside its saved change"
    );
  });

  it("keeps the replaced function's refusals and locks", () => {
    const sql = text();
    assert.match(
      sql,
      /FROM public\.rulesets AS r[\s\S]*?FOR UPDATE;/i,
      "the ruleset row is not locked before the stale check"
    );
    assert.match(
      sql,
      /only the ruleset creator can apply a change[\s\S]*?42501/i,
      "the function does not refuse a non-creator itself"
    );
    assert.match(
      sql,
      /the ruleset changed; try again'\s+USING ERRCODE = '23514'/i,
      "a stale updated_at is not refused with 'the ruleset changed; try again'"
    );
    assert.match(
      sql,
      /only a pending proposal can be applied/i,
      "a proposal that is not pending is not refused"
    );
    assert.match(
      sql,
      /INSERT INTO public\.ruleset_changes \([\s\S]*?change, before_object, after_object, applied_by, undo_of[\s\S]*?VALUES \([\s\S]*?p_change, p_before, p_after, \(select auth\.uid\(\)\), p_undo_of/i,
      "the function does not record the change and its before/after, applied by the caller"
    );
  });
});
