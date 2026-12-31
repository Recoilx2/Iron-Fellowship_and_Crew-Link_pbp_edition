import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Playset copy ids (ticket #649, spec #250): starting a campaign from a
// playset remaps every copied row to an id derived from the new world,
// the item kind and the playset row's id. The derivation is the first
// 128 bits of the SHA-256 of those three parts, read as a uuid, so the
// copy can recompute a remap anywhere without a mapping table. This
// file pins the SQL derivation itself; that the helper really derives
// each copied row's id that way (deterministically, per kind and per
// world) is proven through the start-from-playset path in
// src/api-calls/playsets/startFromPlayset.live.test.ts.
const copyIdFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_copy_id_sha256.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_copy_id_sha256.sql migration (#649)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, copyIdFile()), "utf8");

const helperBody = (sql) => {
  const match = sql.match(
    /CREATE OR REPLACE FUNCTION private\.playset_copy_id[\s\S]*?AS \$\$([\s\S]*?)\$\$;/i
  );
  assert.ok(match, "private.playset_copy_id is not redefined");
  return match[1];
};

// The kinds the copy derives ids for (#649): a location, an NPC, a lore
// entry, a note, a random table and a plot step, a picture (#813), a
// handout (#816), a threat (#817) and a chapter and a scene (#819).
// A migration calling private.playset_copy_id with any other kind
// would derive ids the start-from-playset path never recomputes,
// silently breaking remaps.
const ALLOWED_KINDS = new Set([
  "location",
  "npc",
  "lore",
  "note",
  "random_table",
  "plot_step",
  "picture",
  "handout",
  "threat",
  "chapter",
  "scene",
]);

// Every migration file's text, for scanning playset_copy_id calls.
const allMigrations = () =>
  readdirSync(dir)
    .filter((f) => f.endsWith(".sql"))
    .map((f) => ({ file: f, sql: readFileSync(join(dir, f), "utf8") }));

describe("playset copy id migration (#649)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention after the start-from-playset migration", () => {
    assert.match(copyIdFile(), /^\d{14}_playset_copy_id_sha256\.sql$/);
    const stamp = copyIdFile().slice(0, 14);
    assert.ok(
      stamp > "20270107000000",
      `${copyIdFile()} would run before the migration it redefines`
    );
  });

  it("redefines the helper with its signature, determinism and strictness unchanged", () => {
    const sql = text();
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION private\.playset_copy_id\(copy_world uuid,\s*item_kind text,\s*old_id uuid\)\s*RETURNS uuid/i,
      "the helper's signature changed"
    );
    assert.match(sql, /LANGUAGE sql\s+IMMUTABLE\s+STRICT/i, "the helper is no longer immutable and strict");
  });

  it("derives the id from the first 128 bits of SHA-256 over (world, kind, old id), never a weaker hash", () => {
    const sql = text();
    const body = helperBody(sql);
    // Whitespace-tolerant: the hash expression's exact spacing is an
    // implementation detail, not a contract.
    const normalized = body.replace(/\s+/g, " ");
    assert.ok(
      normalized.includes(
        "sha256(convert_to(copy_world::text || ':' || item_kind || ':' || old_id::text, 'UTF8'))"
      ),
      "the helper does not hash world, kind and old id with sha256(convert_to(...))"
    );
    assert.match(
      body,
      /substring\([\s\S]*?FROM\s+1\s+FOR\s+16\)/i,
      "the helper does not take the first 16 bytes (128 bits) of the digest"
    );
    assert.match(
      body,
      /encode\(\s*substring\([\s\S]*?FROM\s+1\s+FOR\s+16\)\s*,\s*'hex'\s*\)/i,
      "the first 16 digest bytes are not hex-encoded for reading as a uuid"
    );
    assert.match(
      body,
      /substr\(\w+,\s*1,\s*8\)\s*\|\|\s*'-'\s*\|\|\s*substr\(\w+,\s*9,\s*4\)\s*\|\|\s*'-'\s*\|\|\s*substr\(\w+,\s*13,\s*4\)\s*\|\|\s*'-'\s*\|\|\s*substr\(\w+,\s*17,\s*4\)\s*\|\|\s*'-'\s*\|\|\s*substr\(\w+,\s*21,\s*12\)/i,
      "the hex digest is not split 8-4-4-4-12, in order, into uuid groups"
    );
    assert.ok(!/md5|sha1|uuid_generate_v5/i.test(sql), "the migration still uses a forbidden hash");
  });

  it("every playset_copy_id call in the migrations passes a known item kind", () => {
    // Match private.playset_copy_id(<world>, '<kind>', <id>) across all
    // migrations, tolerating any whitespace. The kind is the second
    // argument, a single-quoted string literal.
    const callPattern =
      /private\.playset_copy_id\s*\(\s*[^,]+,\s*'([^']+)'\s*,/gi;
    const offenders = [];
    for (const { file, sql } of allMigrations()) {
      let match;
      while ((match = callPattern.exec(sql)) !== null) {
        const kind = match[1];
        if (!ALLOWED_KINDS.has(kind)) {
          offenders.push(`${file}: kind '${kind}'`);
        }
      }
    }
    assert.deepEqual(
      offenders,
      [],
      `playset_copy_id called with an unknown kind: ${offenders.join("; ")}`
    );
  });
});
