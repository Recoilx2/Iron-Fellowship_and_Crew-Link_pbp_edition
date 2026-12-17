// Shared source scanning for the repo's static checks: listing the
// non-test .ts/.tsx files under a root directory, and parsing one such
// file with the installed `typescript` package (no new dependency).
// Used by scripts/check-duplicate-helpers.mjs (copied-helper lint) and
// supabase/tests/import-cycles.test.mjs (runtime import-cycle test), so
// the walker and parser setup exist in exactly one place.
import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";

export function isTestPath(path, rootDir) {
  const rel = relative(rootDir, path);
  return /\.(test|spec)\.[tj]sx?$/.test(rel) || rel.split(sep).includes("__tests__");
}

export function listSourceFiles(rootDir) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry.name) && !isTestPath(path, rootDir)) out.push(path);
    }
  };
  walk(rootDir);
  return out.sort();
}

export function parseSourceFile(text, file) {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
}
