import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "migrations");

// Builder conversations (#315, part of spec #248; decisions #307, #330):
// one conversation per thread on one ruleset, owned by that ruleset's
// creator; messages follow the conversation and may carry a proposal
// whose state only moves pending -> applied/dismissed; per-user settings
// hold the model pick. Mirrors the GM assistant tables (#128/#148),
// keyed by ruleset instead of campaign.
const builderFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_builder_conversations.sql")
  );
  assert.equal(files.length, 1, "expected one *_builder_conversations.sql");
  return files[0];
};

const text = () => readFileSync(join(dir, builderFile()), "utf8");

describe("builder conversations migration (#315)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention and sorts after the rulesets table it references", () => {
    assert.match(builderFile(), /^\d{14}_builder_conversations\.sql$/);
    const stamp = builderFile().slice(0, 14);
    for (const predecessor of [
      "20261208120000_rulesets.sql",
      "20261209120000_ruleset_ids.sql",
      "20261112134000_campaigns.sql",
      "20261121000004_assistant_conversations.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `does not sort after ${predecessor}`
      );
    }
  });

  it("creates the conversation, message and settings tables keyed by ruleset and owner", () => {
    const sql = text();
    assert.ok(
      /CREATE TABLE IF NOT EXISTS public\.builder_conversations \([\s\S]*?ruleset_id text NOT NULL REFERENCES public\.rulesets \(id\) ON DELETE CASCADE[\s\S]*?owner_id uuid NOT NULL REFERENCES auth\.users \(id\) ON DELETE CASCADE[\s\S]*?title text NOT NULL DEFAULT 'New conversation'/i.test(
        sql
      ),
      "builder_conversations is not keyed by ruleset and owner with a title"
    );
    assert.ok(
      /CREATE TABLE IF NOT EXISTS public\.builder_messages \([\s\S]*?conversation_id uuid NOT NULL REFERENCES public\.builder_conversations \(id\) ON DELETE CASCADE[\s\S]*?role text NOT NULL CHECK \(role IN \('user', 'assistant'\)\)[\s\S]*?proposal jsonb NULL[\s\S]*?proposal_state text NULL/i.test(
        sql
      ),
      "builder_messages does not follow its conversation or carry an optional proposal"
    );
    assert.ok(
      /CREATE TABLE IF NOT EXISTS public\.builder_settings \([\s\S]*?user_id uuid NOT NULL REFERENCES auth\.users \(id\) ON DELETE CASCADE[\s\S]*?model text NULL[\s\S]*?PRIMARY KEY \(user_id\)/i.test(
        sql
      ),
      "builder_settings is not one row per user holding the model pick"
    );
  });

  it("enables row-level security on all three tables and grants the signed-in role", () => {
    const sql = text();
    for (const table of [
      "builder_conversations",
      "builder_messages",
      "builder_settings",
    ]) {
      assert.ok(
        new RegExp(
          `ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`
        ).test(sql),
        `${table} has no row-level security`
      );
      assert.ok(
        new RegExp(
          `GRANT SELECT, INSERT, UPDATE, DELETE ON public\\.${table} TO authenticated`
        ).test(sql),
        `${table} is not granted to authenticated`
      );
    }
  });

  it("lets only the ruleset's creator, as owner, read and write conversations", () => {
    const sql = text();
    assert.ok(
      /CREATE OR REPLACE FUNCTION private\.is_ruleset_creator\(rid text\)[\s\S]*?FROM public\.rulesets[\s\S]*?source = 'user'[\s\S]*?creator = \(select auth\.uid\(\)\)/i.test(
        sql
      ),
      "no creator check against the rulesets table"
    );
    for (const operation of ["select", "insert", "update", "delete"]) {
      assert.ok(
        new RegExp(
          `builder_conversations_${operation}_owner[\\s\\S]*?owner_id = \\(select auth\\.uid\\(\\)\\)[\\s\\S]*?is_ruleset_creator\\(ruleset_id\\)`,
          "i"
        ).test(sql),
        `builder_conversations ${operation} is not creator-owner only`
      );
    }
    assert.ok(
      /is_builder_conversation_owner\(cid uuid\)[\s\S]*?c\.owner_id = \(select auth\.uid\(\)\)[\s\S]*?private\.is_ruleset_creator\(c\.ruleset_id\)/i.test(
        sql
      ),
      "messages do not read through the conversation's creator-owner"
    );
    for (const operation of ["select", "insert", "update", "delete"]) {
      assert.ok(
        new RegExp(
          `builder_messages_${operation}_owner[\\s\\S]*?is_builder_conversation_owner\\(conversation_id\\)`,
          "i"
        ).test(sql),
        `builder_messages ${operation} is not creator-owner only`
      );
    }
  });

  it("keeps each user's builder settings theirs alone", () => {
    const sql = text();
    for (const operation of ["select", "insert", "update", "delete"]) {
      assert.ok(
        new RegExp(
          `builder_settings_${operation}_owner[\\s\\S]*?user_id = \\(select auth\\.uid\\(\\)\\)`,
          "i"
        ).test(sql),
        `builder_settings ${operation} is not owner only`
      );
    }
  });

  it("checks the proposal state against its proposal and role", () => {
    const sql = text();
    assert.ok(
      /builder_messages_proposal_state_valid[\s\S]*?proposal_state IN \('pending', 'applied', 'dismissed', 'invalid'\)/.test(
        sql
      ),
      "proposal_state does not allow pending/applied/dismissed/invalid"
    );
    assert.ok(
      /\(proposal IS NULL AND proposal_state IS NULL\)/.test(sql) &&
        /proposal IS NOT NULL[\s\S]*?role = 'assistant'/.test(sql),
      "a state without a proposal, or a proposal on a user message, is allowed"
    );
  });

  it("only lets a proposal move from pending to applied or dismissed, and only lets inserts land pending or invalid", () => {
    const sql = text();
    assert.ok(
      /CREATE OR REPLACE FUNCTION private\.builder_proposal_state_transition\(\)/.test(
        sql
      ),
      "no proposal transition guard"
    );
    assert.ok(
      /OLD\.proposal_state = 'pending'[\s\S]*?NEW\.proposal_state IN \('applied', 'dismissed'\)/.test(
        sql
      ),
      "the guard does not name pending -> applied/dismissed"
    );
    assert.ok(
      /TG_OP = 'INSERT'[\s\S]*?'pending', 'invalid'/.test(sql),
      "the guard does not let an insert land only as pending or invalid"
    );
    assert.ok(
      /CREATE TRIGGER builder_messages_proposal_state_transition[\s\S]*?BEFORE INSERT OR UPDATE OF proposal_state ON public\.builder_messages/.test(
        sql
      ),
      "the guard is not triggered on builder_messages proposal_state"
    );
    assert.ok(
      /CREATE OR REPLACE FUNCTION private\.builder_proposal_state_transition\(\)[\s\S]*?SET search_path = ''/.test(
        sql
      ),
      "the guard does not pin an empty search_path"
    );
  });

  it("lets conversations and settings name a playset target, exactly one target at a time (#487)", () => {
    const file = "20270112000000_builder_playset_target.sql";
    const sql = readFileSync(join(dir, file), "utf8");
    assert.ok(
      /ADD COLUMN IF NOT EXISTS playset_id text NULL[\s\S]*?REFERENCES public\.playsets \(id\) ON DELETE CASCADE/i.test(
        sql
      ),
      "builder conversations cannot name a playset"
    );
    assert.ok(
      /builder_conversations_exactly_one_target CHECK \(\s*\(ruleset_id IS NULL\) <> \(playset_id IS NULL\)\s*\)/.test(
        sql
      ),
      "a conversation naming both targets or neither is not refused"
    );
    assert.ok(
      /builder_settings_at_most_one_target CHECK \(\s*NOT \(ruleset_id IS NOT NULL AND playset_id IS NOT NULL\)\s*\)/.test(
        sql
      ),
      "a settings row naming both targets is not refused"
    );
    // Deleting a named target clears the settings naming instead of
    // deleting the user's only settings row.
    for (const [column, table] of [
      ["ruleset_id", "rulesets"],
      ["playset_id", "playsets"],
    ]) {
      assert.ok(
        new RegExp(
          `builder_settings[\\s\\S]*?ADD COLUMN IF NOT EXISTS ${column} text NULL\\s+REFERENCES public\\.${table} \\(id\\) ON DELETE SET NULL`
        ).test(sql),
        `builder_settings.${column} does not clear on target delete`
      );
    }
    assert.ok(
      /CREATE INDEX IF NOT EXISTS builder_conversations_by_playset_owner\s+ON public\.builder_conversations \(playset_id, owner_id\)/i.test(
        sql
      ),
      "no playset-owner index on builder conversations"
    );
    assert.match(file, /^\d{14}_builder_playset_target\.sql$/);
    assert.ok(
      file.slice(0, 14) > builderFile().slice(0, 14),
      "the playset target migration does not sort after builder conversations"
    );
    assert.ok(
      file.slice(0, 14) > "20270110000000",
      "the playset target migration does not sort after the latest landed migration"
    );
  });

  it("lets only the playset's creator, as owner, read and write its conversations (#487)", () => {
    const sql = readFileSync(
      join(dir, "20270112000000_builder_playset_target.sql"),
      "utf8"
    );
    for (const operation of ["select", "insert", "update", "delete"]) {
      assert.ok(
        new RegExp(
          `builder_conversations_${operation}_owner[\\s\\S]*?is_playset_creator\\(playset_id\\)`,
          "i"
        ).test(sql),
        `builder_conversations ${operation} is not playset-creator-owner only`
      );
    }
    assert.ok(
      /is_builder_conversation_owner\(cid uuid\)[\s\S]*?c\.owner_id = \(select auth\.uid\(\)\)[\s\S]*?private\.is_playset_creator\(c\.playset_id\)/i.test(
        sql
      ),
      "messages do not read through the conversation's playset creator-owner"
    );
    assert.ok(
      /is_builder_conversation_owner\(cid uuid\)[\s\S]*?private\.is_ruleset_creator\(c\.ruleset_id\)/i.test(
        sql
      ),
      "messages lost their ruleset creator-owner check"
    );
  });

  it("keeps updated_at fresh and removes nothing", () => {
    const sql = text();
    for (const table of [
      "builder_conversations",
      "builder_messages",
      "builder_settings",
    ]) {
      assert.ok(
        new RegExp(`CREATE TRIGGER ${table}_updated_at`).test(sql),
        `${table} has no updated_at trigger`
      );
    }
    assert.ok(!/DROP\s+TABLE|DROP\s+COLUMN/i.test(sql), "migration drops schema");
    assert.ok(
      !/DELETE\s+FROM|TRUNCATE/i.test(sql),
      "migration removes data"
    );
  });
});
