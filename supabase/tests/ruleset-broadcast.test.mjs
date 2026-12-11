import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const sup = join(dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = join(sup, "migrations");
const realtimeAuthDir = join(sup, "realtime-auth");

// Live ruleset updates (#290, decision #276): updating a rulesets row
// (importing over it today, builder edits later) broadcasts an id-only
// message on the ruleset's own private topic, and the realtime receive
// policy lets signed-in users listen while granting no client send.
function onlyFile(dir, suffix, label) {
  const files = readdirSync(dir).filter((f) => f.endsWith(suffix));
  assert.equal(files.length, 1, `expected one *${suffix} file (${label})`);
  return files[0];
}

const migrationFile = () =>
  onlyFile(migrationsDir, "_ruleset_broadcast.sql", "the trigger migration");
const policiesFile = () =>
  onlyFile(
    realtimeAuthDir,
    "_realtime_ruleset_broadcast.sql",
    "the receive policy"
  );

const migrationText = () =>
  readFileSync(join(migrationsDir, migrationFile()), "utf8");
const policiesText = () =>
  readFileSync(join(realtimeAuthDir, policiesFile()), "utf8");

describe("ruleset broadcast trigger (#290)", () => {
  it("is a new dated migration sorting after the ruleset ids migration", () => {
    assert.match(migrationFile(), /^\d{14}_ruleset_broadcast\.sql$/);
    assert.ok(
      migrationFile().slice(0, 14) > "20261209120000",
      `${migrationFile()} would not run after the rulesets table and ids exist`
    );
  });

  it("publishes an id-only message on ruleset:<id> on update", () => {
    const sql = migrationText();
    assert.match(
      sql,
      /CREATE TRIGGER\s+\w+\s+AFTER UPDATE ON public\.rulesets/i,
      "no AFTER UPDATE trigger on public.rulesets"
    );
    assert.match(
      sql,
      /'ruleset:'\s*\|\|\s*NEW\.id/i,
      "the message is not sent on the ruleset:<id> topic"
    );
    assert.match(
      sql,
      /jsonb_build_object\(\s*'id',\s*NEW\.id\s*\)/i,
      "the message does not carry only the ruleset id"
    );
    assert.ok(
      !/broadcast_changes\(/i.test(sql),
      "ruleset content must never be broadcast: the message is id-only"
    );
    assert.match(
      sql,
      /SECURITY DEFINER/i,
      "the trigger function is not SECURITY DEFINER"
    );
  });

  it("sends through the shipped private refresh helper", () => {
    const sql = migrationText();
    assert.match(
      sql,
      /private\.broadcast_realtime_refresh\(\s*'ruleset:'\s*\|\|\s*NEW\.id,\s*jsonb_build_object\(\s*'id',\s*NEW\.id\s*\)\s*\)/i,
      "the trigger does not publish the id-only refresh on ruleset:<id>"
    );
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION private\.broadcast_ruleset_update\(\)[\s\S]*?SECURITY DEFINER/i,
      "the trigger function is not SECURITY DEFINER"
    );
  });
});

describe("ruleset realtime receive policy (#290)", () => {
  it("is a new dated realtime-auth file", () => {
    assert.match(policiesFile(), /^\d{14}_realtime_ruleset_broadcast\.sql$/);
  });

  it("lets signed-in users receive on ruleset topics", () => {
    const sql = policiesText();
    assert.ok(
      sql.includes(
        'DROP POLICY IF EXISTS "realtime ruleset topics readable by signed-in listeners" ON realtime.messages;'
      ),
      "the receive policy is not idempotent"
    );
    assert.match(
      sql,
      /CREATE POLICY "realtime ruleset topics readable by signed-in listeners"[\s\S]*?FOR SELECT\s+TO authenticated/i,
      "no SELECT policy for signed-in listeners"
    );
    assert.match(
      sql,
      /current_setting\('realtime\.topic', true\)\s*~\s*'\^ruleset:/i,
      "the policy does not gate on the ruleset topic"
    );
    assert.match(
      sql,
      /realtime\.messages\.extension\s+IN\s*\(\s*'broadcast',\s*'presence'\s*\)/i,
      "the policy does not receive broadcasts (and their join probes)"
    );
    assert.ok(
      !/\bTO\s+anon\b/i.test(sql),
      "signed-out listeners are granted the topic"
    );
  });

  it("grants no client send on ruleset topics", () => {
    const sql = policiesText();
    assert.ok(
      !/FOR INSERT/i.test(sql),
      "a client INSERT (send) policy would let anyone forge a reload signal"
    );

    // The shipped INSERT allowlist is what would actually let a client
    // send: it must not match ruleset topics either, or the property
    // above would silently stop holding.
    const shipped = readFileSync(
      join(sup, "realtime-auth", "20261127200000_realtime_shared_broadcasts.sql"),
      "utf8"
    );
    const insertPolicy = shipped.slice(
      shipped.indexOf("FOR INSERT TO authenticated"),
      shipped.indexOf("COMMIT;")
    );
    assert.ok(insertPolicy.length > 0, "shipped INSERT policy not found");
    assert.ok(
      !insertPolicy.includes("ruleset"),
      "the shipped send allowlist matches ruleset topics"
    );

    // Signed-out listeners: the only anon policy shipped reads homebrew
    // channels, and it must never mention a ruleset topic.
    const anon = readFileSync(
      join(
        sup,
        "realtime-auth",
        "20261112135000_realtime_channel_policies.sql"
      ),
      "utf8"
    );
    assert.ok(
      anon.includes("LIKE 'homebrew%'"),
      "the shipped anon policy is not the homebrew-only one"
    );
    assert.ok(
      !anon.includes("ruleset:"),
      "the shipped anon policy matches a ruleset topic"
    );
  });
});
