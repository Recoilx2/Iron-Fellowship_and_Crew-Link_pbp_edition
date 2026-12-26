import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The creator's edited version of a builder proposal (#381, part of
// spec #250): beside the proposal a builder reply saved, its
// creator may save an edited version while it is still pending, and
// a reload then shows -- and Apply sends -- the edited version.
// Who may write stays with the messages table's owner policies;
// when it may be written is a trigger mirroring the proposal state
// lifecycle: pending only.
const editsFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_builder_proposal_edits.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_builder_proposal_edits.sql"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, editsFile()), "utf8");

describe("builder proposal edits migration (#381)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the builder messages and apply migrations it builds on", () => {
    assert.match(editsFile(), /^\d{14}_builder_proposal_edits\.sql$/);
    const stamp = editsFile().slice(0, 14);
    for (const predecessor of [
      // The builder messages table gaining the column.
      "20261215120000_builder_conversations.sql",
      // The latest proposal-apply migration before this one.
      "20270117000000_playset_proposal_apply_tables.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${editsFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("adds the edited proposal column guardedly, carried only by a message with a proposal", () => {
    const sql = text();
    assert.ok(
      /ADD COLUMN IF NOT EXISTS edited_proposal jsonb NULL/i.test(sql),
      "edited_proposal is not added guardedly"
    );
    assert.ok(
      /builder_messages_edited_proposal_valid[\s\S]*?edited_proposal IS NULL OR proposal IS NOT NULL/i.test(
        sql
      ),
      "an edited proposal does not require a proposal beside it"
    );
  });

  it("refuses saving an edited version unless the proposal is pending, on insert and on update", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION private\.builder_proposal_edit_guard\(\)/i
    );
    assert.match(
      sql,
      /BEFORE INSERT OR UPDATE OF edited_proposal ON public\.builder_messages/i
    );
    assert.match(
      sql,
      /NEW\.edited_proposal IS NOT NULL[\s\S]*?NEW\.proposal_state IS DISTINCT FROM 'pending'/i,
      "an insert carrying an edit is not confined to pending proposals"
    );
    assert.match(
      sql,
      /NEW\.edited_proposal IS DISTINCT FROM OLD\.edited_proposal[\s\S]*?OLD\.proposal_state IS DISTINCT FROM 'pending'/i,
      "an update changing the edit is not confined to pending proposals"
    );
    assert.match(sql, /can only be saved while its proposal is pending/i);
  });

  it("leaves who may write to the existing owner policies, and is additive", () => {
    const sql = text();
    assert.ok(
      !/CREATE POLICY|DROP POLICY|GRANT|DISABLE ROW LEVEL SECURITY/i.test(sql),
      "the migration does not touch access rules"
    );
    assert.ok(!/DROP\s+(TABLE|COLUMN)/i.test(sql), "migration is not additive");
    assert.ok(!/DELETE\s+FROM|TRUNCATE/i.test(sql), "migration removes data");
  });
});
