import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

const documentsFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_builder_documents.sql")
  );
  assert.ok(files.length > 0, "no *_builder_documents.sql migration");
  assert.equal(
    files.length,
    1,
    "more than one *_builder_documents.sql migration"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, documentsFile()), "utf8");

const imageTypesFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_builder_documents_image_types.sql")
  );
  assert.ok(files.length > 0, "no *_builder_documents_image_types.sql migration");
  assert.equal(
    files.length,
    1,
    "more than one *_builder_documents_image_types.sql migration"
  );
  return files[0];
};

describe("builder documents storage (#324)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(documentsFile(), /^\d{14}_builder_documents\.sql$/);
  });

  it("sorts after the rulesets migrations it builds on", () => {
    const stamp = documentsFile().slice(0, 14);
    assert.ok(
      stamp > "20261211120000",
      `${documentsFile()} would run before an already-applied migration`
    );
  });

  it("keeps builder documents in a private bucket capped at 10 MB of text", () => {
    const sql = text();
    assert.ok(
      /INSERT\s+INTO\s+storage\.buckets/i.test(sql),
      "no storage bucket is created"
    );
    assert.ok(/builder-documents/.test(sql), "bucket is not named builder-documents");
    assert.ok(
      /public\s*,\s*false|public\s*=\s*false/i.test(sql),
      "builder-documents bucket is not private"
    );
    assert.ok(
      /file_size_limit[\s\S]*?10485760/i.test(sql),
      "builder-documents bucket is not capped at 10 MB"
    );
    assert.ok(
      /allowed_mime_types[\s\S]*?text\/plain/i.test(sql),
      "builder-documents bucket accepts more than stored text"
    );
  });

  it("pins the bucket's types to stored text plus the playset image types (#377)", () => {
    assert.match(
      imageTypesFile(),
      /^\d{14}_builder_documents_image_types\.sql$/
    );
    assert.ok(
      imageTypesFile().slice(0, 14) > documentsFile().slice(0, 14),
      `${imageTypesFile()} does not sort after ${documentsFile()}`
    );
    const sql = readFileSync(join(dir, imageTypesFile()), "utf8");
    assert.ok(
      /storage\.buckets/i.test(sql),
      "no storage bucket is updated"
    );
    assert.ok(/builder-documents/.test(sql), "bucket is not named builder-documents");
    assert.ok(
      /public\s*=\s*false/i.test(sql),
      "builder-documents bucket is not kept private"
    );
    assert.ok(
      /file_size_limit\s*=\s*10485760/i.test(sql),
      "builder-documents bucket is not kept capped at 10 MB"
    );
    for (const type of [
      "text/plain",
      "image/png",
      "image/jpeg",
      "image/webp",
    ]) {
      assert.ok(
        sql.includes(`'${type}'`),
        `builder-documents bucket does not allow ${type}`
      );
    }
    // The pin is exact: every allowed-types list this migration sets
    // holds precisely those four types and nothing else.
    const expectedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
      "text/plain",
    ];
    const lists = [...sql.matchAll(/ARRAY\[([^\]]+)\]/gi)].map((match) =>
      [...match[1].matchAll(/'([^']+)'/g)].map((type) => type[1]).sort()
    );
    assert.ok(lists.length > 0, "no allowed-types list is set");
    for (const list of lists) {
      assert.deepEqual(list, expectedTypes);
    }
    // The uploader-only policies from the documents migration cover the
    // playset folder unchanged, so this migration sets no access rules.
    assert.ok(
      !/CREATE POLICY/i.test(sql),
      "image types migration must not replace the documents access rules"
    );
  });

  it("lets only the uploader read and write their documents", () => {
    const sql = text();
    assert.ok(/CREATE POLICY/i.test(sql), "no storage access rules");
    assert.ok(
      /storage\.objects/i.test(sql),
      "rules are not on storage.objects"
    );
    for (const op of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      assert.ok(
        new RegExp(`FOR ${op}\\b`, "i").test(sql),
        `no ${op} rule on the builder-documents bucket`
      );
    }
    assert.ok(
      /split_part\s*\(\s*name\s*,\s*'\/'\s*,\s*1\s*\)\s*=\s*\(select\s+auth\.uid\(\)\)::text/i.test(
        sql
      ),
      "rules are not scoped to the uploader's own folder"
    );
    assert.ok(
      !/\bTO\s+anon\b/i.test(sql),
      "signed-out readers are granted access"
    );
    assert.ok(
      !/\bTO\s+PUBLIC\b/i.test(sql),
      "everyone is granted access"
    );
  });
});
