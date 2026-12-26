import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Playset images (#485, spec #250): the private `playset-images` bucket
// holds a playset's images at <playset id>/<item id>/<file>, and only the
// playset's creator reads or writes them (decision #358), mirroring the
// `world-images` bucket with the creator in place of the world's GMs.
const imagesFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_playset_images.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_playset_images.sql migration (#485)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, imagesFile()), "utf8");

describe("playset images migration (#485)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(imagesFile(), /^\d{14}_playset_images\.sql$/);
  });

  it("sorts after the playset locations migration", () => {
    const stamp = imagesFile().slice(0, 14);
    assert.ok(
      stamp > "20261230000000",
      `${imagesFile()} would run before an already-applied migration`
    );
  });

  it("creates the private playset-images bucket", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO\s+storage\.buckets\s*\(\s*id,\s*name,\s*public\s*\)\s*VALUES\s*\(\s*'playset-images',\s*'playset-images',\s*false\s*\)/i
    );
  });

  it("lets only the playset's creator read and write its objects", () => {
    const sql = text();
    for (const policy of [
      "playset_images_select_creator",
      "playset_images_insert_creator",
      "playset_images_update_creator",
      "playset_images_delete_creator",
    ]) {
      assert.match(
        sql,
        new RegExp(`CREATE POLICY\\s+"${policy}"\\s+ON\\s+storage\\.objects`, "i"),
        `missing ${policy}`
      );
    }
    for (const operation of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      assert.match(
        sql,
        new RegExp(`FOR ${operation} TO authenticated[\\s\\S]*?playset-images[\\s\\S]*?is_playset_creator`, "i"),
        `no creator-only ${operation} policy`
      );
    }
    // Each named policy's own block carries the bucket and the creator
    // check, so one policy cannot borrow another's clauses.
    const blocks = sql.split(/CREATE POLICY\s+"/i).slice(1);
    for (const [operation, policy] of [
      ["SELECT", "playset_images_select_creator"],
      ["INSERT", "playset_images_insert_creator"],
      ["UPDATE", "playset_images_update_creator"],
      ["DELETE", "playset_images_delete_creator"],
    ]) {
      const block = blocks.find((b) => b.startsWith(`${policy}"`));
      assert.ok(block, `missing ${policy} block`);
      assert.match(block, new RegExp(`FOR ${operation} TO authenticated`, "i"));
      assert.match(block, /bucket_id\s*=\s*'playset-images'/i);
      assert.match(block, /is_playset_creator/i);
    }
    assert.match(
      sql,
      /GRANT SELECT, INSERT, UPDATE, DELETE ON storage\.objects TO authenticated/i
    );
    assert.ok(!/\bTO\s+anon\b/i.test(sql), "signed-out callers are granted access");
  });
});
