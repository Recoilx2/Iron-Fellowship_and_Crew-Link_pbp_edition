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
