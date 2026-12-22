import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Playset copy ids (ticket #649, spec #250): starting a campaign from a
// playset remaps every copied row to an id derived from the new world,
// the item kind and the playset row's id. The derivation is the first
// 128 bits of the SHA-256 of those three parts, read as a uuid, so the
// copy can recompute a remap anywhere without a mapping table.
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

// The derivation the ticket specifies, recomputed with Node's SHA-256:
// the first 128 bits (32 hex chars) of the digest, hyphenated as a uuid.
const copyId = (world, kind, oldId) => {
  const hex = createHash("sha256")
    .update(`${world}:${kind}:${oldId}`, "utf8")
    .digest("hex")
    .slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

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
    assert.ok(
      body.includes(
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

  it("is deterministic: the same world, kind and old id always give the same copy id", () => {
    const world = "11111111-1111-1111-1111-111111111111";
    const oldId = "22222222-2222-2222-2222-222222222222";
    const first = copyId(world, "location", oldId);
    assert.match(
      first,
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      "the derived id is not a uuid"
    );
    assert.equal(copyId(world, "location", oldId), first);
  });

  it("gives different copy ids for a different kind or world", () => {
    const world = "11111111-1111-1111-1111-111111111111";
    const otherWorld = "33333333-3333-3333-3333-333333333333";
    const oldId = "22222222-2222-2222-2222-222222222222";
    const base = copyId(world, "location", oldId);
    assert.notEqual(copyId(world, "npc", oldId), base, "kind does not change the copy id");
    assert.notEqual(copyId(otherWorld, "location", oldId), base, "world does not change the copy id");
    assert.notEqual(
      copyId(world, "location", "44444444-4444-4444-4444-444444444444"),
      base,
      "the old id does not change the copy id"
    );
  });
});
