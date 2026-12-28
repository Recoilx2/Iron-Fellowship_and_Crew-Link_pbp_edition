import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

const imagesFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_assistant_images.sql")
  );
  assert.ok(files.length > 0, "no *_assistant_images.sql migration");
  assert.equal(files.length, 1, "more than one *_assistant_images.sql migration");
  return files[0];
};

const text = () => readFileSync(join(dir, imagesFile()), "utf8");

describe("gm assistant images storage", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(imagesFile(), /^\d{14}_assistant_images\.sql$/);
  });

  it("carries image attachments on the message row", () => {
    const sql = text();
    assert.ok(
      /ALTER\s+TABLE\s+public\.assistant_messages[\s\S]*?image_paths/i.test(sql),
      "no image_paths column on assistant_messages"
    );
    assert.ok(
      /CHECK[\s\S]*?cardinality\s*\(\s*image_paths\s*\)/i.test(sql),
      "an image-only message is not allowed past the text rule"
    );
    assert.ok(
      /DROP\s+CONSTRAINT\s+IF\s+EXISTS\s+assistant_messages_content_required/i.test(
        sql
      ),
      "the old text-only rule is left in place"
    );
  });

  it("keeps assistant images in a private bucket with the chat image limits", () => {
    const sql = text();
    assert.ok(
      /INSERT\s+INTO\s+storage\.buckets/i.test(sql),
      "no storage bucket is created"
    );
    assert.ok(/assistant-images/.test(sql), "bucket is not named assistant-images");
    assert.ok(
      /public\s*,\s*false|public\s*=\s*false/i.test(sql),
      "the assistant-images bucket is not private"
    );
    // The cap and the accepted types follow the chat image limits, so the
    // one deployment setting sizes both.
    assert.ok(
      /CHAT_IMAGE_MAX_MB/.test(sql),
      "the bucket cap does not read the CHAT_IMAGE_MAX_MB deployment setting"
    );
    for (const mime of ["image/png", "image/jpeg", "image/gif", "image/webp"]) {
      assert.ok(sql.includes(mime), `the bucket does not accept ${mime}`);
    }
  });

  it("re-pins the bucket cap on every start, like the chat-images bucket (#991)", () => {
    const apply = readFileSync(join(dir, "..", "migrate", "apply.sh"), "utf8");
    // Both image buckets are pinned from the one CHAT_IMAGE_MAX_MB setting
    // in the same every-start step, so neither cap can drift from the
    // setting the migrations froze it at.
    assert.ok(
      /chat-images[\s\S]{0,80}assistant-images|assistant-images[\s\S]{0,80}chat-images/.test(
        apply
      ),
      "apply.sh does not pin both image buckets together on every start"
    );
    assert.ok(
      /file_size_limit/.test(apply),
      "apply.sh does not set any bucket file_size_limit outside migrations"
    );
    // One loop body, one bytes value: the pin cannot set the two buckets
    // from different caps, because it never names either cap separately.
    assert.ok(
      /for bucket in chat-images assistant-images/.test(apply),
      "apply.sh does not pin both buckets in one every-start loop"
    );
    assert.ok(
      /file_size_limit = \$\{chat_image_bytes\}/.test(apply),
      "the every-start pin does not set the cap from the one CHAT_IMAGE_MAX_MB bytes"
    );
    assert.ok(
      /WHERE id = '\$\{bucket\}'/.test(apply),
      "the every-start pin does not address each bucket by the loop variable"
    );
  });

  it("lets only the owning GM read and write an image", () => {
    const sql = text();
    assert.ok(/CREATE POLICY/i.test(sql), "no storage access rules");
    assert.ok(/storage\.objects/i.test(sql), "rules are not on storage.objects");
    for (const op of ["SELECT", "INSERT", "UPDATE", "DELETE"]) {
      assert.ok(
        new RegExp(`FOR ${op}\\b`, "i").test(sql),
        `no ${op} rule on the assistant-images bucket`
      );
    }
    // The first path segment is the uploader, and the second names a
    // conversation they own: another member of the campaign fails both.
    assert.ok(
      /split_part\s*\(\s*(?:storage\.objects\.)?name\s*,\s*'\/'\s*,\s*1\s*\)[\s\S]{0,80}auth\.uid\(\)/i.test(
        sql
      ),
      "the rules do not compare the uploader folder with the caller"
    );
    assert.ok(
      /is_assistant_conversation_owner/i.test(sql),
      "the rules do not check that the caller owns the conversation"
    );
    assert.ok(
      !/is_campaign_member/i.test(sql),
      "campaign membership grants access: a co-GM would read the GM's images"
    );
    assert.ok(!/\bTO\s+anon\b/i.test(sql), "signed-out readers are granted access");
    assert.ok(!/\bTO\s+PUBLIC\b/i.test(sql), "everyone is granted access");
  });
});
