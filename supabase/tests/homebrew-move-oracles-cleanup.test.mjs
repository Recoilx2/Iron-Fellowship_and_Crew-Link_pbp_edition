import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

const cleanupFile = () => {
  const files = readdirSync(dir).filter((f) =>
    f.endsWith("_homebrew_move_oracles_cleanup.sql")
  );
  assert.equal(
    files.length,
    1,
    "expected one *_homebrew_move_oracles_cleanup.sql migration (#255)"
  );
  return files[0];
};

const text = () => readFileSync(join(dir, cleanupFile()), "utf8");

describe("homebrew move oracle cleanup migration (#255)", () => {
  it("follows the <UTC timestamp>_<short-name>.sql convention", () => {
    assert.match(cleanupFile(), /^\d{14}_homebrew_move_oracles_cleanup\.sql$/);
  });

  it("sorts after the migration that creates homebrew_moves", () => {
    const stamp = cleanupFile().slice(0, 14);
    assert.ok(
      stamp > "20261112132000",
      `${cleanupFile()} runs before public.homebrew_moves exists`
    );
  });

  it("drops the oracles key from every stored homebrew move", () => {
    const sql = text();
    assert.match(
      sql,
      /UPDATE\s+public\.homebrew_moves/i,
      "no update of public.homebrew_moves"
    );
    assert.match(
      sql,
      /SET\s+data\s*=\s*data\s*-\s*'oracles'/i,
      "the stored data does not lose its oracles key"
    );
    assert.match(
      sql,
      /WHERE\s+data\s*\?\s*'oracles'/i,
      "the update is not limited to rows that carry oracles"
    );
  });

  it("leaves base-game move oracles and other homebrew tables alone", () => {
    const sql = text();
    assert.ok(
      !/homebrew_oracle_(tables|collections)/i.test(sql),
      "the cleanup touches homebrew oracle tables or collections"
    );
    assert.ok(
      !/homebrew_moves\s*\([^)]*oracles/i.test(sql),
      "the cleanup changes the homebrew_moves schema"
    );
  });
});
