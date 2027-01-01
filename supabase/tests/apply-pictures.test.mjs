import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The apply's pictures step (#835, spec #708): pictures are uploaded
// to storage first, then the apply adds their playset_pictures
// records in the same transaction, at position 10 so later steps
// can reference pictures by key. A record must name files already
// in that adventure's folder, checked as the caller (the step runs
// SECURITY INVOKER, so another adventure's folder fails on the
// storage read rule); a digest the adventure already holds maps
// the key to the existing record. This static test pins the file
// name, the step's position and invoker setting, the grants and
// the storage/digest checks; the live test proves the apply itself.
const applyFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_apply_pictures.sql")
  );
  assert.equal(files.length, 1, "expected one *_apply_pictures.sql");
  return files[0];
};

const text = () => readFileSync(join(dir, applyFile()), "utf8");

const functionSection = (sql, qualifiedName) => {
  const plain = sql.indexOf(`CREATE FUNCTION ${qualifiedName}`);
  const replaced = sql.indexOf(
    `CREATE OR REPLACE FUNCTION ${qualifiedName}`
  );
  const start = plain >= 0 ? plain : replaced;
  assert.ok(start >= 0, `${qualifiedName} is not defined`);
  const marker =
    plain >= 0
      ? `CREATE FUNCTION ${qualifiedName}`
      : `CREATE OR REPLACE FUNCTION ${qualifiedName}`;
  const rest = sql.slice(start + marker.length);
  const next = rest.search(
    /CREATE (?:OR REPLACE )?FUNCTION (?:public|private)\./
  );
  return next >= 0 ? rest.slice(0, next) : rest;
};

describe("apply pictures migration (#835)", () => {
  it("is named 20270301180000_apply_pictures.sql and sorts after the migrations it waits on", () => {
    assert.equal(applyFile(), "20270301180000_apply_pictures.sql");
    const stamp = applyFile().slice(0, 14);
    for (const predecessor of [
      // The one transactional apply (#824) whose step list this
      // extends, the adventure staging (#823) whose document it
      // reads, the picture records (#813) it writes and the
      // picture-library bucket rules (#832) its file check reads
      // storage under.
      "20270301170000_apply_adventure_document.sql",
      "20270301160000_adventure_staging.sql",
      "20270301060000_picture_records.sql",
      "20270301070000_picture_library_storage.sql",
    ]) {
      assert.ok(
        stamp > predecessor.slice(0, 14),
        `${applyFile()} does not sort after ${predecessor}`
      );
    }
  });

  it("registers the pictures step at position 10, first in the apply", () => {
    const sql = text();
    const rows =
      /INSERT INTO private\.adventure_apply_steps \(position, kind, function_name\) VALUES[\s\S]*?\(\s*10\s*,\s*'pictures'\s*,\s*'apply_document_pictures'\s*\)/i.exec(
        sql
      );
    assert.ok(rows, "the pictures step is not seeded at position 10");
  });

  it("the pictures step is an invoker step returning the ids map, checking the caller from auth.uid()", () => {
    const section = functionSection(text(), "private.apply_document_pictures");
    assert.match(
      section,
      /^\(\s*pid text,\s*document jsonb,\s*ids jsonb\s*\)\s*RETURNS jsonb\s*LANGUAGE plpgsql\s*SECURITY INVOKER\s*SET search_path = ''/i,
      "apply_document_pictures is not an invoker (pid, document, ids) -> jsonb step"
    );
    assert.ok(
      !/SECURITY DEFINER/i.test(section),
      "the pictures step must run with the caller's own access, so the file check reads storage as the caller"
    );
    assert.match(section, /auth\.uid\(\)/i);
    assert.ok(
      /p\.creator = v_uid[\s\S]*?ERRCODE = '42501'/i.test(section),
      "the pictures step does not refuse a non-creator with 42501"
    );
    assert.match(
      section,
      /document -> 'pictures'/i,
      "the pictures step does not read the document's pictures list"
    );
    assert.match(section, /ERRCODE = '23514'/i);
  });

  it("writes a playset_pictures record from every stored file fact, hidden by default", () => {
    const section = functionSection(text(), "private.apply_document_pictures");
    for (const column of [
      "storage_name",
      "preview_name",
      "digest",
      "original_file_name",
      "package_path",
      "mime_type",
      "size_bytes",
      "width",
      "height",
      "caption",
      "tags",
      "kind",
      "shared_with_players",
    ]) {
      assert.ok(
        section.includes(column),
        `the pictures step does not write ${column}`
      );
    }
    for (const field of [
      "storageName",
      "previewName",
      "digest",
      "mimeType",
      "sizeBytes",
      "width",
      "height",
      "originalFileName",
      "packagePath",
      "caption",
      "tags",
      "kind",
      "hidden",
    ]) {
      assert.ok(
        section.includes(field),
        `the pictures step does not read the document field ${field}`
      );
    }
    assert.ok(
      /v_hidden := true/i.test(section),
      "hidden does not default to true"
    );
    assert.ok(
      /INSERT INTO public\.playset_pictures/i.test(section),
      "the pictures step does not add playset_pictures records"
    );
    assert.ok(
      /jsonb_set\(ids, ARRAY\['pictures', v_key\]/i.test(section),
      "the ids map does not gain each picture key's record id"
    );
  });

  it("checks the file and its preview in storage as the caller, naming the key and file, and keeps records in the adventure's own folder", () => {
    const section = functionSection(text(), "private.apply_document_pictures");
    assert.ok(
      /storage\.objects[\s\S]*?bucket_id = 'picture-library'[\s\S]*?name = v_storage/i.test(
        section
      ),
      "the pictures step does not check the stored file in the picture-library bucket"
    );
    assert.ok(
      /storage\.objects[\s\S]*?name = v_preview/i.test(section),
      "the pictures step does not check the stored preview in the picture-library bucket"
    );
    assert.ok(
      /pictures "%": file/i.test(section),
      "a missing file does not fail naming the picture's key and file"
    );
    assert.ok(
      /starts_with\(v_storage, 'playsets\/' \|\| pid \|\| '\/'\)/i.test(section),
      "a record naming a file outside the adventure's own folder is not refused"
    );
  });

  it("a digest the adventure already holds maps the key to the existing record", () => {
    const section = functionSection(text(), "private.apply_document_pictures");
    assert.ok(
      /FROM public\.playset_pictures[\s\S]*?playset_id = pid[\s\S]*?digest = v_digest/i.test(
        section
      ),
      "the pictures step does not look up an existing record by playset and digest"
    );
  });

  it("grants execution to signed-in users only, never anon or PUBLIC", () => {
    const sql = text();
    assert.match(
      sql,
      /REVOKE EXECUTE ON FUNCTION private\.apply_document_pictures\(text, jsonb, jsonb\) FROM PUBLIC, anon;\s*GRANT EXECUTE ON FUNCTION private\.apply_document_pictures\(text, jsonb, jsonb\) TO authenticated/i,
      "apply_document_pictures is not granted to signed-in users only"
    );
    assert.ok(
      !/GRANT[^;]*\b(anon|PUBLIC)\b[^;]*ON FUNCTION/i.test(sql),
      "a function is granted to anon or PUBLIC"
    );
  });
});
