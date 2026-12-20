import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Applying a ruleset change records a version in one step (#320, part of
// spec #248; decisions #307, #330): one creator-only database function
// writes the new content and settings, records the change beside its
// object before and after, marks an undone change (or the proposal
// message) in the same transaction, and refuses other callers, a stale
// `updated_at`, another ruleset's change to undo, a change already
// undone, and a proposal message outside the caller's conversation on
// the ruleset.
const changesFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_ruleset_changes.sql")
  );
  assert.equal(files.length, 1, "expected one *_ruleset_changes.sql");
  return files[0];
};

const text = () => readFileSync(join(dir, changesFile()), "utf8");

describe("ruleset changes migration (#320)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the tables and triggers it builds on", () => {
    assert.match(changesFile(), /^\d{14}_ruleset_changes\.sql$/);
    const stamp = changesFile().slice(0, 14);
    for (const predecessor of [
      "20261208120000_rulesets.sql",
      "20261211120000_ruleset_broadcast.sql",
      // The builder conversations migration (#315) whose messages the
      // apply function marks applied: this file must run after it.
      "20261215120000_builder_conversations.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${changesFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("creates the ruleset changes table holding the change, the object before and after, who applied it, when, and whether it was undone", () => {
    const sql = text();
    assert.ok(
      /CREATE TABLE IF NOT EXISTS public\.ruleset_changes \([\s\S]*?ruleset_id text NOT NULL REFERENCES public\.rulesets \(id\) ON DELETE CASCADE[\s\S]*?change jsonb NOT NULL[\s\S]*?before_object jsonb[\s\S]*?after_object jsonb[\s\S]*?applied_by uuid REFERENCES auth\.users \(id\) ON DELETE SET NULL[\s\S]*?created_at timestamptz NOT NULL DEFAULT now\(\)[\s\S]*?undone boolean NOT NULL DEFAULT false/i.test(
        sql
      ),
      "ruleset_changes does not hold a ruleset's applied changes with before/after, applier, time and undone flag"
    );
    assert.match(
      sql,
      /CREATE INDEX IF NOT EXISTS ruleset_changes_by_ruleset[\s\S]*?\(ruleset_id, created_at DESC\)/i,
      "no newest-first index for a ruleset's change history"
    );
  });

  it("enables row-level security, lets only the ruleset's creator read a ruleset's changes, and grants no direct writes", () => {
    const sql = text();
    assert.match(
      sql,
      /ALTER TABLE public\.ruleset_changes ENABLE ROW LEVEL SECURITY/i
    );
    assert.match(
      sql,
      /GRANT SELECT ON public\.ruleset_changes TO authenticated/i
    );
    assert.ok(
      /ruleset_changes_select_creator[\s\S]*?private\.is_ruleset_creator\(ruleset_id\)/i.test(
        sql
      ),
      "ruleset_changes select is not limited to the ruleset's creator through #315's private.is_ruleset_creator helper"
    );
    assert.match(
      sql,
      /REVOKE INSERT, UPDATE, DELETE ON public\.ruleset_changes FROM PUBLIC, anon, authenticated/i,
      "direct writes on the change history are not revoked from PUBLIC, anon and authenticated"
    );
    assert.ok(
      !/GRANT SELECT, INSERT/i.test(sql) &&
        !/GRANT [^;]*\bINSERT\b[^;]*ON public\.ruleset_changes/i.test(sql) &&
        !/GRANT ALL[^;]*ON public\.ruleset_changes/i.test(sql) &&
        !/CREATE POLICY "ruleset_changes_(insert|update|delete)_creator"/i.test(
          sql
        ),
      "signed-in users can write change history rows directly, bypassing apply_ruleset_change"
    );
    assert.ok(
      !/\bTO\s+anon\b/i.test(sql),
      "signed-out users are granted a ruleset change table or function"
    );
  });

  it("pins the apply function's search_path, execute revocation and row locks", () => {
    const sql = text();
    assert.ok(
      /SECURITY DEFINER\s+SET search_path = ''/i.test(sql),
      "apply_ruleset_change does not pin an empty search_path"
    );
    assert.ok(
      /REVOKE EXECUTE ON FUNCTION public\.apply_ruleset_change\([\s\S]*?FROM PUBLIC, anon/i.test(
        sql
      ),
      "apply_ruleset_change is not revoked from PUBLIC and anon before the authenticated grant"
    );
    assert.ok(
      /FROM public\.rulesets AS r[\s\S]*?FOR UPDATE;/i.test(sql),
      "the ruleset row is not locked before the stale check"
    );
    assert.ok(
      /only a pending proposal can be applied/i.test(sql),
      "a proposal that is not pending is not refused"
    );
  });

  it("checks the caller is the ruleset's creator inside the apply function itself", () => {
    const sql = text();
    assert.ok(
      /CREATE OR REPLACE FUNCTION public\.apply_ruleset_change\([\s\S]*?SECURITY DEFINER/i.test(
        sql
      ),
      "apply_ruleset_change is not a security-definer function"
    );
    assert.ok(
      /only the ruleset creator can apply a change[\s\S]*?42501/i.test(sql),
      "the function does not refuse a non-creator itself"
    );
    assert.ok(
      /GRANT EXECUTE ON FUNCTION public\.apply_ruleset_change\([\s\S]*?TO authenticated/i.test(
        sql
      ),
      "the apply function is not granted to signed-in users"
    );
  });

  it("refuses a stale updated_at with the agreed message and sets updated_at itself", () => {
    const sql = text();
    assert.ok(
      /the ruleset changed; try again'\s+USING ERRCODE = '23514'/i.test(sql),
      "a stale updated_at is not refused with 'the ruleset changed; try again' under a normal refusal code (23514, never 40001: the gateway turns serialization_failure into a 504 and the message never reaches the caller)"
    );
    assert.ok(
      !/USING ERRCODE = '40001'/i.test(sql),
      "the stale refusal uses ERRCODE 40001, which the gateway masks as an upstream timeout"
    );
    assert.ok(
      /IS DISTINCT FROM p_expected_updated_at/i.test(sql),
      "the stale check does not compare against the caller's updated_at"
    );
    assert.ok(
      /UPDATE public\.rulesets[\s\S]*?content = p_content[\s\S]*?settings = p_settings[\s\S]*?updated_at = now\(\)/i.test(
        sql
      ),
      "the function does not write content and settings and set updated_at itself"
    );
  });

  it("takes an optional undo_of, marks that change undone, and refuses another ruleset's change or one already undone", () => {
    const sql = text();
    assert.ok(
      /p_undo_of uuid DEFAULT NULL/i.test(sql),
      "apply_ruleset_change takes no optional undo_of"
    );
    assert.ok(
      /belongs to another ruleset/i.test(sql),
      "an undo_of naming another ruleset's change is not refused"
    );
    assert.ok(
      /already undone/i.test(sql),
      "an undo_of naming an already-undone change is not refused"
    );
    assert.ok(
      /UPDATE public\.ruleset_changes SET undone = true[\s\S]*?id = p_undo_of/i.test(
        sql
      ),
      "an undo_of call does not mark that change undone"
    );
  });

  it("takes the proposal's message id, refuses a message outside the caller's conversation on this ruleset, and marks it applied", () => {
    const sql = text();
    assert.ok(
      /p_proposal_message_id uuid DEFAULT NULL/i.test(sql),
      "apply_ruleset_change takes no proposal message id"
    );
    assert.ok(
      /builder_messages[\s\S]*?builder_conversations[\s\S]*?owner_id = \(select auth\.uid\(\)\)[\s\S]*?ruleset_id = p_ruleset_id/i.test(
        sql
      ),
      "the proposal message is not checked against the caller's conversation on this ruleset"
    );
    assert.ok(
      /not in your conversation on this ruleset/i.test(sql),
      "a message outside the caller's conversation on this ruleset is not refused"
    );
    assert.ok(
      /UPDATE public\.builder_messages SET proposal_state = 'applied'[\s\S]*?id = p_proposal_message_id/i.test(
        sql
      ),
      "the proposal message is not marked applied in the same transaction"
    );
  });

  it("records the change with its before and after in the same function", () => {
    const sql = text();
    assert.ok(
      /INSERT INTO public\.ruleset_changes \([\s\S]*?change, before_object, after_object, applied_by, undo_of[\s\S]*?VALUES \([\s\S]*?p_change, p_before, p_after, \(select auth\.uid\(\)\), p_undo_of/i.test(
        sql
      ),
      "the function does not record the change and its before/after, applied by the caller"
    );
  });
});
