import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// Picture library storage (#832, spec #708): the private
// `picture-library` bucket holds each picture once per adventure under
// its digest (playsets/<adventure id>/<digest>.<ext>, previews
// <digest>-preview.jpg beside them) and per world (worlds/<world id>/).
// Every read uses the viewer's own token (ADR 0003), so the storage
// rules are the only gate: the creator and a GM of a world linked to
// the adventure read adventure files, a world's GMs read world files,
// and a campaign member reads either only through a revealed record
// of their world naming the file. Nobody overwrites a file -- there
// is no update rule at all.
const storageFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_picture_library_storage.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_picture_library_storage.sql migration (#832)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, storageFile()), "utf8");

// The slice defining one function, from its CREATE FUNCTION line to
// the next CREATE FUNCTION (or end of file).
const functionSection = (sql, qualifiedName) => {
  const marker = qualifiedName.replace(".", "\\.");
  const start = sql.search(
    new RegExp(`CREATE (?:OR REPLACE )?FUNCTION ${marker}`, "i")
  );
  assert.ok(start >= 0, `${qualifiedName} is not defined`);
  const rest = sql.slice(start);
  const next = rest
    .slice(1)
    .search(/CREATE (?:OR REPLACE )?FUNCTION (?:public|private)\./i);
  return next >= 0 ? rest.slice(0, next + 1) : rest;
};

describe("picture library storage migration (#832)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on the agreed stamp, after the picture records and the world adventure link", () => {
    assert.equal(storageFile(), "20270301070000_picture_library_storage.sql");
    const stamp = storageFile().slice(0, 14);
    assert.ok(
      stamp > "20270301060000",
      `${storageFile()} would run before the picture records it reads`
    );
    assert.ok(
      stamp > "20270301020000",
      `${storageFile()} would run before the world adventure link helpers it uses`
    );
  });

  it("creates the private picture-library bucket limited to 10 MB and PNG, JPEG, GIF and WebP", () => {
    const sql = text();
    assert.match(
      sql,
      /INSERT INTO\s+storage\.buckets\s*\(\s*id,\s*name,\s*public,\s*file_size_limit,\s*allowed_mime_types\s*\)\s*VALUES\s*\(\s*'picture-library',\s*'picture-library',\s*false,\s*10485760,\s*ARRAY\['image\/png',\s*'image\/jpeg',\s*'image\/gif',\s*'image\/webp'\]\s*\)/i,
      "the bucket is not private, capped at 10 MB and limited to PNG/JPEG/GIF/WebP"
    );
    assert.match(
      sql,
      /ON CONFLICT \(id\) DO UPDATE SET public = false, file_size_limit = EXCLUDED\.file_size_limit, allowed_mime_types = EXCLUDED\.allowed_mime_types/i,
      "re-running the migration does not re-pin the bucket limits"
    );
  });

  it("gives reads, writes and deletes rules on the bucket for signed-in users only, and no rule allows an update", () => {
    const sql = text();
    for (const [operation, policy] of [
      ["SELECT", "picture_library_select"],
      ["INSERT", "picture_library_insert"],
      ["DELETE", "picture_library_delete"],
    ]) {
      assert.match(
        sql,
        new RegExp(
          `CREATE POLICY\\s+"${policy}" ON storage\\.objects\\s+FOR ${operation} TO authenticated[\\s\\S]*?bucket_id\\s*=\\s*'picture-library'`,
          "i"
        ),
        `no ${operation} policy on the picture-library bucket`
      );
    }
    assert.ok(
      !/FOR UPDATE\b/i.test(sql),
      "an update policy exists: a file could be overwritten"
    );
    assert.ok(
      !/CREATE POLICY\s+"picture_library_update"/i.test(sql),
      "an update policy exists: a file could be overwritten"
    );
    assert.ok(
      !/\bTO\s+anon\b/i.test(sql),
      "signed-out callers are granted access"
    );
    assert.match(
      sql,
      /GRANT SELECT, INSERT, DELETE ON storage\.objects TO authenticated/i,
      "signed-in users are not granted the storage operations the rules allow"
    );
  });

  it("works the adventure or world out of the file's path and lets the creator, a linked world's GM and revealed-record members read adventure files", () => {
    const sql = text();
    const section = functionSection(sql, "private.can_read_picture_library");
    // The adventure comes from the path, never from a record: a GM of
    // world A therefore reads nothing of adventure B.
    assert.match(
      section,
      /private\.is_playset_creator\(private\.picture_library_playset_id\(objname\)\)/i,
      "the adventure's creator cannot read through the path rule"
    );
    assert.match(
      section,
      /private\.is_gm_of_world_using_playset\(private\.picture_library_playset_id\(objname\)\)/i,
      "a GM of a world linked to the adventure cannot read through the path rule"
    );
    // A member reads only through a revealed record of a world linked
    // to this adventure naming this file or its preview.
    assert.match(
      section,
      /w\.playset_id\s*=\s*private\.picture_library_playset_id\(objname\)/i,
      "a revealed record unlocks an adventure file without the record's world being linked to that adventure"
    );
    assert.match(
      section,
      /wp\.shared_with_players/i,
      "a hidden record unlocks a file for a member"
    );
    assert.match(
      section,
      /wp\.storage_name\s*=\s*objname\s+OR\s+wp\.preview_name\s*=\s*objname/i,
      "a revealed record does not unlock the file and preview it names"
    );
    assert.match(
      section,
      /private\.is_world_viewer\(wp\.world_id\)/i,
      "a revealed record unlocks a file for someone outside the world's campaign"
    );
    // World files: the world's GMs, or a member through a revealed
    // record of that world naming the file.
    assert.match(
      section,
      /private\.is_world_gm\(private\.picture_library_world_id\(objname\)\)/i,
      "a world's GMs cannot read its files through the path rule"
    );
    assert.match(
      section,
      /wp\.world_id\s*=\s*private\.picture_library_world_id\(objname\)/i,
      "a revealed record of another world unlocks this world's files"
    );
  });

  it("lets only the creator write in the adventure folder and a world's GMs in the world's folder, under digest-shaped names", () => {
    const section = functionSection(
      text(),
      "private.picture_library_can_insert"
    );
    assert.match(
      section,
      /private\.is_playset_creator\(private\.picture_library_playset_id\(objname\)\)/i,
      "someone other than the creator can write in the adventure folder"
    );
    assert.match(
      section,
      /private\.is_world_gm\(private\.picture_library_world_id\(objname\)\)/i,
      "someone other than a world's GMs can write in the world's folder"
    );
    const sql = text();
    assert.match(
      sql,
      /\^\[0-9a-f\]\{64\}.*-preview\\\.jpg.*\(\?:png\|jpe\?g\|webp\|gif\)|\^\[0-9a-f\]\{64\}.*\(\?:png\|jpe\?g\|webp\|gif\).*-preview\\\.jpg/i,
      "writes are not limited to a digest plus an allowed extension, or its preview name"
    );
  });

  it("lets the writer delete only while no world's record names the file", () => {
    const section = functionSection(
      text(),
      "private.picture_library_can_delete"
    );
    assert.match(
      section,
      /private\.is_playset_creator\(private\.picture_library_playset_id\(objname\)\)/i,
      "the adventure's creator cannot delete from the adventure folder"
    );
    assert.match(
      section,
      /private\.is_world_gm\(private\.picture_library_world_id\(objname\)\)/i,
      "a world's GMs cannot delete from the world's folder"
    );
    assert.match(
      section,
      /NOT EXISTS\s*\(\s*SELECT 1\s+FROM public\.world_pictures/i,
      "a file a world's record still names can be deleted"
    );
    assert.match(
      section,
      /wp\.storage_name\s*=\s*objname\s+OR\s+wp\.preview_name\s*=\s*objname/i,
      "the delete block does not cover both the file and its preview"
    );
  });

  it("keeps every helper a definer function with a pinned search path, as the storage rules require", () => {
    const sql = text();
    for (const helper of [
      "private.picture_library_playset_id",
      "private.picture_library_world_id",
      "private.can_read_picture_library",
      "private.picture_library_can_insert",
      "private.picture_library_can_delete",
    ]) {
      const section = functionSection(sql, helper);
      assert.match(
        section,
        /LANGUAGE sql\s+STABLE\s+SECURITY DEFINER\s+SET search_path = ''/i,
        `${helper} is not a stable definer helper with a pinned search path`
      );
    }
  });
});
