import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "migrations");

// Each assistant reply records whether the model that wrote it takes
// tools (ticket #977, part of spec #251), so the no-tools notice stays
// with the replies a no-tools model wrote after the GM switches models.
// Additive, re-runnable, and no access change: the messages table's
// existing owner-GM policies already cover the new column.
const stateFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_assistant_message_model_takes_tools.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_assistant_message_model_takes_tools.sql"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, stateFile()), "utf8");

describe("assistant message model_takes_tools migration (#977)", () => {
  it("sorts after every migration it builds on", () => {
    const stamp = stateFile().slice(0, 14);
    assert.match(
      stateFile(),
      /^\d{14}_assistant_message_model_takes_tools\.sql$/
    );
    // Only migrations at or below this cutoff existed when this migration
    // was written, so only those must sort before it. Later migrations
    // sort after it by design and need no entry here.
    const cutoff = "20270124000000";
    assert.ok(
      stamp > cutoff,
      "does not sort after the newest migration that existed when it was written"
    );
    for (const other of readdirSync(dir).filter(
      (f) => /^\d{14}_/.test(f) && f !== stateFile() && f.slice(0, 14) <= cutoff
    )) {
      assert.ok(stamp > other.slice(0, 14), `does not sort after ${other}`);
    }
  });

  it("records on each message whether its writing model takes tools", () => {
    const sql = text();
    assert.ok(
      /ALTER TABLE public\.assistant_messages[\s\S]*?ADD COLUMN IF NOT EXISTS model_takes_tools boolean NULL/i.test(
        sql
      ),
      "assistant_messages gains no nullable model_takes_tools column"
    );
  });

  it("is additive and re-runnable", () => {
    const sql = text();
    assert.ok(!/DROP\s+(TABLE|COLUMN)\s/i.test(sql), "migration drops a table or column");
    assert.ok(!/DELETE\s+FROM|TRUNCATE/i.test(sql), "migration removes data");
    assert.ok(/IF NOT EXISTS/i.test(sql), "migration is not guarded for a re-run");
  });
});
