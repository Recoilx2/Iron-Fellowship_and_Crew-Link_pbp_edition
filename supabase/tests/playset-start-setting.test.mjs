import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const migrationsDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "migrations"
);
const srcDir = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "src"
);

// The start function's ruleset-to-setting mapping must not drift from
// the app's ruleset profiles (#684, spec #264): a copied Starforged
// ruleset starts its campaign's world in the Forge, as the app's own
// world creation does (#524). This test reads the latest definition of
// start_campaign_from_playset across the migrations and the mapping in
// src/config/rulesetProfile.ts, and fails when they pair rulesets and
// settings differently.

// Every migration that defines start_campaign_from_playset, oldest
// first; the last one is the definition the database runs. Later
// migrations replace the function in place (CREATE OR REPLACE,
// #811, #812), so both spellings count (#812 review).
const startFunctionFiles = () =>
  readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort()
    .filter((f) =>
      /CREATE (?:OR REPLACE )?FUNCTION public\.start_campaign_from_playset/.test(
        readFileSync(join(migrationsDir, f), "utf8")
      )
    );

const latestStartSql = () => {
  const files = startFunctionFiles();
  assert.ok(files.length > 0, "no migration defines start_campaign_from_playset");
  return readFileSync(join(migrationsDir, files[files.length - 1]), "utf8");
};

// Extract the ruleset-to-setting pairs from the start function's CASE
// expression: each WHEN names a Datasworn ruleset id and a setting
// key, and the ELSE names the fallback setting key.
function pairsFromStartSql(sql) {
  const caseMatch = sql.match(
    /CASE\s+WHEN\s+\w+\s*=\s*'([^']+)'\s+THEN\s+'([^']+)'\s+ELSE\s+'([^']+)'\s+END/i
  );
  assert.ok(caseMatch, "no CASE mapping a ruleset id to a setting key in the start function");
  const [, rulesetId, settingKey, elseKey] = caseMatch;
  return { [rulesetId]: settingKey, "*": elseKey };
}

// Extract the same pairs from src/config/rulesetProfile.ts: each
// shipped profile's Datasworn id and its world.settingKey, plus the
// generic profile's fallback (the Ironsworn setting key).
function pairsFromProfileTs() {
  const ts = readFileSync(
    join(srcDir, "config", "rulesetProfile.ts"),
    "utf8"
  );
  const pairs = {};
  // Each shipped profile block: id: "<datasworn id>" ... settingKey: "<key>"
  const profileBlocks = ts.matchAll(
    /id:\s*"([^"]+)"[\s\S]{0,2000}?settingKey:\s*"([^"]+)"/g
  );
  for (const match of profileBlocks) {
    pairs[match[1]] = match[2];
  }
  assert.ok(
    Object.keys(pairs).length >= 2,
    "could not read the shipped profiles' setting keys from rulesetProfile.ts"
  );
  // The generic profile (profileFor's default branch) reuses the
  // Ironsworn profile, so its setting key is the Ironsworn one.
  const ironlands = pairs["classic"];
  assert.ok(ironlands, "the classic profile's setting key is missing");
  pairs["*"] = ironlands;
  return pairs;
}

// Normalise a pairs map to only the entries that differ from the
// fallback: the SQL CASE covers the classic ruleset through its ELSE
// branch while the TS profiles list it explicitly, and both mean the
// same thing.
function normalizePairs(pairs) {
  const fallback = pairs["*"];
  const result = { "*": fallback };
  for (const [key, value] of Object.entries(pairs)) {
    if (key !== "*" && value !== fallback) {
      result[key] = value;
    }
  }
  return result;
}

describe("playset start setting mapping (#684)", () => {
  it("pairs rulesets and settings the same way as src/config/rulesetProfile.ts", () => {
    const fromSql = normalizePairs(pairsFromStartSql(latestStartSql()));
    const fromTs = normalizePairs(pairsFromProfileTs());
    assert.deepEqual(
      fromSql,
      fromTs,
      "the start function's ruleset-to-setting mapping has drifted from rulesetProfile.ts"
    );
  });

  it("reads the Datasworn package id, not just the catalogue row id, so a copied ruleset takes its source's setting", () => {
    const sql = latestStartSql();
    assert.match(
      sql,
      /content->>'_id'/i,
      "the start function does not read the ruleset's Datasworn package id from content"
    );
    assert.match(
      sql,
      /COALESCE\([\s\S]{0,80}content->>'_id'[\s\S]{0,80},\s*\w+\.id\s*\)/i,
      "the start function does not fall back to the row id for built-in rulesets"
    );
  });
});
