import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

// The journey prompt post (ticket #346, spec #249): when the journey
// counter (#341) signals, the mover's client posts one prompt naming
// the setting's move. The post carries the move id as a structured
// column — never parsed from the text, and never with a roll — so the
// roll-button ticket (#342) renders from the field. This migration
// adds that column, keeps it non-blank when present, and pins it at
// insert like a posted roll.
const promptFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_journey_prompt_post.sql")
  );
  assert.ok(files.length > 0, "no *_journey_prompt_post.sql migration");
  assert.equal(
    files.length,
    1,
    "more than one *_journey_prompt_post.sql migration"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, promptFile()), "utf8");

describe("journey prompt post migration (#346)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention on a later stamp than the journey counter", () => {
    assert.match(promptFile(), /^\d{14}_journey_prompt_post\.sql$/);
    const stamp = promptFile().slice(0, 14);
    assert.ok(
      stamp > "20261222000000",
      "the journey prompt post must sort after the 20261222000000 journey counter"
    );
  });

  it("adds the move id as a nullable structured column on chat posts, non-blank when present", () => {
    const sql = text();
    assert.ok(
      /ALTER TABLE public\.chat_posts[\s\S]*?ADD COLUMN IF NOT EXISTS journey_prompt_move_id text NULL/i.test(
        sql
      ),
      "chat posts gain no nullable journey prompt move id"
    );
    assert.ok(
      /chat_posts_journey_prompt_move_id_nonblank[\s\S]*?CHECK \(\s*journey_prompt_move_id IS NULL\s*OR char_length\(trim\(journey_prompt_move_id\)\) > 0\s*\)/i.test(
        sql
      ),
      "a journey prompt move id can be blank"
    );
  });

  it("pins the move id at insert, so an edit changes only the words", () => {
    const sql = text();
    assert.ok(
      /CREATE OR REPLACE FUNCTION public\.keep_chat_journey_prompt_immutable\(\)[\s\S]*?OLD\.journey_prompt_move_id IS DISTINCT FROM NEW\.journey_prompt_move_id/i.test(
        sql
      ),
      "nothing refuses a change to a posted journey prompt's move id"
    );
    assert.ok(
      /BEFORE UPDATE ON public\.chat_posts[\s\S]*?EXECUTE FUNCTION public\.keep_chat_journey_prompt_immutable\(\)/i.test(
        sql
      ),
      "no trigger guards the journey prompt move id"
    );
  });

  it("leaves the roll lock (and its momentum burns) untouched", () => {
    const sql = text();
    assert.ok(
      !/CREATE OR REPLACE FUNCTION public\.keep_chat_roll_immutable/i.test(sql),
      "the journey prompt migration restates the roll lock instead of pinning only its own column"
    );
  });
});
