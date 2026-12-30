import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = join(root, "migrations");

/** The one migration file whose name ends with this suffix. */
export function migrationFileName(suffix) {
  const files = readdirSync(dir).filter((f) => f.endsWith(suffix));
  assert.equal(files.length, 1, `expected one *${suffix}`);
  return files[0];
}

/** The text of the one migration file whose name ends with this suffix. */
export function migrationTextFor(suffix) {
  return readFileSync(join(dir, migrationFileName(suffix)), "utf8");
}

/**
 * Asserts a migration sorts after every migration at or below the
 * cutoff that existed when it was written. Later migrations sort after
 * it by design and need no entry in the cutoff.
 */
export function assertMigrationSortsAfterCutoff(file, cutoff) {
  const stamp = file.slice(0, 14);
  assert.ok(
    stamp > cutoff,
    "does not sort after the newest migration that existed when it was written"
  );
  for (const other of readdirSync(dir).filter(
    (f) => /^\d{14}_/.test(f) && f !== file && f.slice(0, 14) <= cutoff
  )) {
    assert.ok(stamp > other.slice(0, 14), `does not sort after ${other}`);
  }
}
