import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

const whispersFile = () => {
  const files = readdirSync(dir).filter((f) => f.endsWith("_chat_whispers.sql"));
  assert.ok(files.length > 0, "no *_chat_whispers.sql migration");
  assert.equal(files.length, 1, "more than one *_chat_whispers.sql migration");
  return files[0];
};

const sql = () => readFileSync(join(dir, whispersFile()), "utf8");

// Strip comments so prose naming a rule cannot satisfy (or trip) a check.
const code = (text) =>
  text
    .replace(/--[^\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");

describe("chat whispers migration (#433)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp", () => {
    assert.match(whispersFile(), /^\d{14}_chat_whispers\.sql$/);
    const stamp = whispersFile().slice(0, 14);
    // Sorts after the newest migration on the base: the playset content
    // filter copy chain ending 20270122000000, and after every rule this
    // file restates (post search, the explicit-person helpers, the active
    // character insert rule and the image-hardening edit trigger).
    for (const predecessor of [
      "20270122000000",
      "20261127000000",
      "20261128000000",
      "20261121000000",
      "20261117000000",
      "20261114000000",
    ]) {
      assert.ok(
        stamp > predecessor,
        `${whispersFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("adds the whisper recipient list without touching existing posts", () => {
    const text = code(sql());
    assert.ok(
      /ALTER TABLE\s+public\.chat_posts\s+ADD COLUMN IF NOT EXISTS\s+whisper_recipient_ids\s+uuid\[\]\s+NOT NULL\s+DEFAULT\s+'\{\}'/i.test(
        text
      ),
      "chat_posts has no whisper_recipient_ids uuid[] NOT NULL DEFAULT '{}'"
    );
  });

  it("defines the explicit-person can-read-post helper over the channel and GM-only rules", () => {
    const text = code(sql());
    assert.ok(
      /CREATE OR REPLACE FUNCTION\s+private\.can_read_post_as\(pid uuid,\s*uid uuid\)/i.test(
        text
      ),
      "no private.can_read_post_as(pid uuid, uid uuid) helper"
    );
    const helper = text
      .split("CREATE OR REPLACE FUNCTION private.can_read_post_as(pid uuid, uid uuid)")[1]
      ?.split("CREATE OR REPLACE FUNCTION")[0];
    assert.ok(helper, "the can-read-post helper has no body");
    assert.ok(/SECURITY DEFINER/i.test(helper), "the helper must run as definer");
    assert.ok(/SET\s+search_path\s*=\s*''/i.test(helper), "the helper does not pin its search path");
    assert.ok(
      /private\.can_read_channel_as\(p\.channel_id,\s*uid\)/i.test(helper),
      "the helper does not require reading the channel"
    );
    assert.ok(
      /NOT\s+p\.gms_only\s+OR\s+private\.is_campaign_gm_as\(ch\.campaign_id,\s*uid\)/i.test(
        helper
      ),
      "the helper does not narrow GM-only posts to GMs"
    );
    assert.ok(
      /p\.author_id\s*=\s*uid/i.test(helper),
      "the helper does not let the author read a whisper"
    );
    assert.ok(
      /uid\s*=\s*ANY\s*\(\s*p\.whisper_recipient_ids\s*\)/i.test(helper),
      "the helper does not let a recipient read a whisper"
    );
    assert.ok(
      /private\.is_campaign_gm_as\(ch\.campaign_id,\s*uid\)/i.test(helper),
      "the helper does not let a campaign GM read a whisper"
    );
    assert.ok(
      /cardinality\(p\.whisper_recipient_ids\)\s*=\s*0/i.test(helper),
      "ordinary posts (no recipients) are not readable by every channel reader"
    );
    assert.ok(
      /CREATE OR REPLACE FUNCTION\s+private\.can_read_post\(pid uuid\)[\s\S]*?private\.can_read_post_as\(pid,\s*\(select auth\.uid\(\)\)\)/i.test(
        text
      ),
      "no can_read_post(pid) delegating to auth.uid()"
    );
    assert.ok(
      !/GRANT\s+[\w\s,]*EXECUTE\s+ON\s+FUNCTION\s+private\./i.test(text),
      "a private helper is granted to an app role"
    );
  });

  it("redefines the post read rule through the helper", () => {
    const text = code(sql());
    assert.ok(
      /DROP POLICY IF EXISTS "chat_posts_select_visible" ON public\.chat_posts/i.test(text),
      "the old select rule is not dropped"
    );
    assert.ok(
      /CREATE POLICY "chat_posts_select_visible" ON public\.chat_posts\s+FOR SELECT\s+TO authenticated\s+USING\s*\(\s*private\.can_read_post\(chat_posts\.id\)\s*\)/i.test(
        text
      ),
      "the select rule does not read through private.can_read_post"
    );
  });

  it("redefines the insert rule, refusing whisper recipients who cannot read the channel", () => {
    const text = code(sql());
    assert.ok(
      /DROP POLICY IF EXISTS "chat_posts_insert_visible" ON public\.chat_posts/i.test(text),
      "the old insert rule is not dropped"
    );
    assert.ok(
      /CREATE POLICY "chat_posts_insert_visible" ON public\.chat_posts\s+FOR INSERT/i.test(text),
      "no replacement insert rule"
    );
    // The carried-over clauses from the active-character insert rule.
    for (const [pattern, why] of [
      [/author_id\s*=\s*\(select auth\.uid\(\)\)/i, "author is not pinned to the caller"],
      [/private\.can_read_channel\(chat_posts\.channel_id\)/i, "the caller need not read the channel"],
      [/NOT\s+ch\.archived/i, "archived channels accept posts"],
      [/c\.is_active/i, "inactive speakers are accepted"],
      [/speaker_npc_id\s+IS NULL/i, "the NPC speaker clause is lost"],
      [/NOT\s+chat_posts\.gms_only/i, "the GM-only clause is lost"],
    ]) {
      assert.ok(pattern.test(text), why);
    }
    assert.ok(
      /unnest\(chat_posts\.whisper_recipient_ids\)/i.test(text),
      "the insert rule never looks at the whisper recipients"
    );
    assert.ok(
      /NOT\s+private\.can_read_channel_as\(chat_posts\.channel_id,/i.test(text),
      "a recipient who cannot read the channel is not refused"
    );
  });

  it("pins the recipient list in the post edit trigger", () => {
    const text = code(sql());
    assert.ok(
      /CREATE OR REPLACE FUNCTION\s+private\.enforce_chat_post_edits\(\)/i.test(text),
      "the edit trigger function is not redefined here"
    );
    assert.ok(
      /NEW\.whisper_recipient_ids\s+IS DISTINCT FROM\s+OLD\.whisper_recipient_ids/i.test(
        text
      ),
      "changing a whisper's recipients after posting is not refused"
    );
    assert.ok(
      /DROP TRIGGER IF EXISTS chat_posts_enforce_edits ON public\.chat_posts/i.test(text),
      "the edit trigger is not rebound"
    );
  });

  it("reads a stored image exactly when its post reads, through the same helper", () => {
    const text = code(sql());
    assert.ok(
      /CREATE OR REPLACE FUNCTION\s+private\.can_read_chat_image\(objname text,\s*objowner uuid\)/i.test(
        text
      ),
      "the chat image read check is not redefined here"
    );
    const fn = text
      .split("CREATE OR REPLACE FUNCTION private.can_read_chat_image(objname text, objowner uuid)")[1]
      ?.split("CREATE OR REPLACE FUNCTION")[0];
    assert.ok(fn, "the image read check has no body");
    assert.ok(
      /private\.can_read_post_as\(p\.id,\s*\(select auth\.uid\(\)\)\)/i.test(fn),
      "image reads do not go through private.can_read_post_as"
    );
    assert.ok(
      /objname\s*=\s*ANY\s*\(\s*p\.image_paths\s*\)/i.test(fn),
      "image reads are not bound to the post's attached image paths"
    );
    assert.ok(
      /objowner\s*=\s*\(select auth\.uid\(\)\)/i.test(fn) &&
        /NOT EXISTS/i.test(fn),
      "pending uploads are no longer readable only by their uploader"
    );
  });
});
