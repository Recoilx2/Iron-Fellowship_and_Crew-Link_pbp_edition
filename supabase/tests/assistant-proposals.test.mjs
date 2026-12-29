import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "migrations");

// GM assistant proposals (ticket #407, part of spec #251): one table
// keyed to the reply a proposal belongs to, the full state set later
// tickets use, and owner-only access through the existing
// conversation-owner check. Additive, re-runnable, owner-GM only.
const stateFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_assistant_proposals.sql")
  );
  assert.equal(files.length, 1, "expected one *_assistant_proposals.sql");
  return files[0];
};

const text = () => readFileSync(join(dir, stateFile()), "utf8");

describe("assistant proposals migration (#407)", () => {
  it("sorts after every migration it builds on", () => {
    const stamp = stateFile().slice(0, 14);
    assert.match(stateFile(), /^\d{14}_assistant_proposals\.sql$/);
    // Only migrations at or below this cutoff existed when this migration
    // was written, so only those must sort before it. Later migrations
    // sort after it by design and need no entry here.
    const cutoff = "20270122000000";
    assert.ok(
      stamp > cutoff,
      "does not sort after the newest migration that existed when it was written"
    );
    for (const other of readdirSync(dir).filter(
      (f) => /^\d{14}_/.test(f) && f !== stateFile() && f.slice(0, 14) <= cutoff
    )) {
      assert.ok(stamp > other.slice(0, 14), `does not sort after ${other}`);
    }
  });

  it("keys each proposal to its reply and carries the full state set", () => {
    const sql = text();
    assert.ok(/CREATE TABLE IF NOT EXISTS public\.assistant_proposals/i.test(sql));
    assert.ok(
      /message_id uuid NOT NULL REFERENCES public\.assistant_messages \(id\) ON DELETE CASCADE/i.test(
        sql
      ),
      "proposals are not keyed to the reply with a cascade"
    );
    assert.ok(/kind text NOT NULL/i.test(sql));
    assert.ok(/proposal jsonb NOT NULL/i.test(sql));
    assert.ok(/problem text NULL/i.test(sql));
    assert.ok(
      /applied_automatically boolean NOT NULL DEFAULT false/i.test(sql),
      "the applied-automatically flag is missing"
    );
    for (const state of [
      "pending",
      "invalid",
      "applied",
      "dismissed",
      "sent",
      "failed",
    ]) {
      assert.ok(
        sql.includes(`'${state}'`),
        `the state set is missing ${state}`
      );
    }
  });

  it("is additive and re-runnable", () => {
    const sql = text();
    assert.ok(!/DROP\s+(TABLE|COLUMN)\s/i.test(sql), "migration drops a table or column");
    assert.ok(!/DELETE\s+FROM|TRUNCATE/i.test(sql), "migration removes data");
    assert.ok(/IF NOT EXISTS/i.test(sql), "migration is not guarded for a re-run");
  });

  it("reads and writes only through the conversation-owner check", () => {
    const sql = text();
    assert.ok(/ENABLE ROW LEVEL SECURITY/i.test(sql));
    // The helper walks proposal -> message -> conversation and reuses
    // the existing conversation-owner check, so co-GMs, players and
    // outsiders read and write nothing.
    assert.ok(
      /CREATE OR REPLACE FUNCTION private\.is_assistant_message_owner[\s\S]*?private\.is_assistant_conversation_owner\(m\.conversation_id\)/i.test(
        sql
      ),
      "the owner helper does not reuse the conversation-owner check"
    );
    for (const policy of [
      "assistant_proposals_select_owner",
      "assistant_proposals_insert_owner",
      "assistant_proposals_update_owner",
      "assistant_proposals_delete_owner",
    ]) {
      assert.ok(
        new RegExp(
          `CREATE POLICY "${policy}"[\\s\\S]*?private\\.is_assistant_message_owner\\(message_id\\)`,
          "i"
        ).test(sql),
        `${policy} does not use the owner check`
      );
    }
    assert.ok(
      /GRANT SELECT, INSERT, UPDATE, DELETE ON public\.assistant_proposals TO authenticated/i.test(
        sql
      )
    );
  });

  it("broadcasts on the assistant GM topic like the messages do", () => {
    const sql = text();
    assert.ok(
      /TG_TABLE_NAME = 'assistant_proposals'[\s\S]*?assistant_messages[\s\S]*?assistant_conversations/i.test(
        sql
      ),
      "the broadcast helper has no proposals branch walking to the campaign"
    );
    assert.ok(
      /CREATE TRIGGER realtime_broadcast_assistant_proposals[\s\S]*?broadcast_gm_only_change\(\)/i.test(
        sql
      ),
      "no broadcast trigger on the proposals table"
    );
  });

  it("is followed by the owner-only broadcast migration (#1233)", () => {
    // Ticket #1233: the proposals migration above publishes full rows
    // on campaign-gm:<cid>:assistant, a topic every campaign GM may
    // join, while the tables' policies admit only the owning GM. The
    // follow-up migration keeps the topic and the owning GM's live
    // updates but publishes no row data for the private tables.
    const ownerOnly = readFileSync(
      join(dir, "20270126000000_assistant_broadcast_owner_only.sql"),
      "utf8"
    );
    assert.ok(
      "20270126000000" > "20270125000000",
      "the owner-only migration does not sort after the newest migration"
    );
    // The helper is replaced whole, so the new definition must keep
    // every branch the proposals definition carried — including the
    // shared outline versions and the world / plot-step branches.
    const branches = (body) =>
      [...body.matchAll(/TG_TABLE_NAME(?:\s+IN\s*\(([^)]*)\)|\s*=\s*'([^']+)')/g)]
        .map((match) => match[1] ?? match[2])
        .flatMap((list) =>
          list.split(",").map((entry) => entry.trim().replace(/'/g, ""))
        );
    for (const table of branches(text())) {
      assert.ok(
        branches(ownerOnly).includes(table),
        `the owner-only broadcast helper dropped the ${table} branch`
      );
    }
    // The three owner-only tables publish a payload-free refresh on
    // the assistant topic: no row, no key, nothing for a co-GM to read.
    assert.ok(
      /TG_TABLE_NAME IN \('assistant_conversations', 'assistant_messages', 'assistant_proposals'\)[\s\S]{0,400}?broadcast_realtime_refresh\(\s*'campaign-gm:' \|\| cid \|\| ':' \|\| family\s*\)/i.test(
        ownerOnly
      ),
      "the private assistant tables do not publish a payload-free refresh"
    );
    // The refresh branch runs before the row broadcasts, so a private
    // table can never fall through to a full-row publish.
    const refreshAt = ownerOnly.indexOf("broadcast_realtime_refresh(");
    const rowsAt = ownerOnly.indexOf("realtime.broadcast_changes(");
    assert.ok(refreshAt > -1, "no refresh publish in the new definition");
    assert.ok(rowsAt > refreshAt, "full-row broadcasts still come first");
    // Outline versions stay shared full-row broadcasts on the topic.
    assert.ok(
      /TG_TABLE_NAME = 'assistant_outline_versions'/i.test(ownerOnly),
      "the shared outline-versions branch is missing"
    );
    assert.ok(
      /CREATE OR REPLACE FUNCTION private\.broadcast_gm_only_change\(\)/i.test(
        ownerOnly
      ),
      "the broadcast helper is not replaced whole"
    );
  });

  it("keeps every broadcast branch the previous definition carried", () => {
    // The helper is re-defined whole (CREATE OR REPLACE replaces the
    // entire body), so a branch dropped here silently stops another
    // table's live updates — the plot-steps live test caught exactly
    // that. Every table branch the previous re-definition carried must
    // still be here.
    const previous = readFileSync(
      join(dir, "20261229000000_world_plot_steps_broadcast.sql"),
      "utf8"
    );
    const sql = text();
    const branches = (body) =>
      [...body.matchAll(/TG_TABLE_NAME(?:\s+IN\s*\(([^)]*)\)|\s*=\s*'([^']+)')/g)]
        .map((match) => match[1] ?? match[2])
        .flatMap((list) =>
          list.split(",").map((entry) => entry.trim().replace(/'/g, ""))
        );
    for (const table of branches(previous)) {
      assert.ok(
        branches(sql).includes(table),
        `the re-defined broadcast helper dropped the ${table} branch`
      );
    }
  });
});
