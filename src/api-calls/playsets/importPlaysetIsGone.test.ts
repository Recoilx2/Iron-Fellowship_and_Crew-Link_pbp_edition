import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * The old row-by-row playset importer stays gone (#871): package
 * import reads a whole package through the reader, the checks, the
 * prepare step, the staging and the one apply, so the importer that
 * created each row through its own call — and hand-rolled its own
 * rollback — has no place left. This test keeps it from coming back
 * by name: the files are gone, and nothing under `src` or `e2e`
 * still mentions the importer except this test.
 */

const ROOT = process.cwd();
const THIS_FILE = join(
  ROOT,
  "src/api-calls/playsets/importPlaysetIsGone.test.ts"
);
const GONE = "importPlayset";
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", ".work"]);

/** Every file under `dir`, as absolute paths, skipping build output. */
function filesUnder(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      found.push(...filesUnder(path));
      continue;
    }
    found.push(path);
  }
  return found;
}

describe("the old playset importer stays gone (#871)", () => {
  it("has no importer module or unit test left", () => {
    for (const path of [
      "src/api-calls/playsets/importPlayset.ts",
      "src/api-calls/playsets/importPlayset.test.ts",
    ]) {
      expect(existsSync(join(ROOT, path)), path).toBe(false);
    }
  });

  it("is named nowhere in src or e2e except this test", () => {
    const named: string[] = [];
    for (const dir of ["src", "e2e"]) {
      for (const path of filesUnder(join(ROOT, dir))) {
        if (path === THIS_FILE) continue;
        if (!statSync(path).isFile()) continue;
        if (readFileSync(path, "utf8").includes(GONE)) {
          named.push(relative(ROOT, path).split(sep).join("/"));
        }
      }
    }
    expect(named).toEqual([]);
  });
});
