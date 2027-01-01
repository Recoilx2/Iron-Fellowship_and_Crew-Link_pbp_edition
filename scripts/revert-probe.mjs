// A targeted "do the changed tests fail on the old code" probe: check `head`
// out in a scratch worktree under .work/, put every changed non-test file
// back as it is at the fork point (the merge-base of `base` and `head`, so a
// base that moved on after this change branched does not drag in other
// tickets' files, matching `job.py revert-check`), then run only the changed
// test files (`npx vitest run`, plus `node --test` for node:test files).
// Prints RED (exit 0) when they fail with an assertion,
// NOT RED (exit 1) when they all pass, and INCONCLUSIVE (exit 2) when the
// old code does not load or compile, so a crash is never mistaken for proof.
// Seconds to minutes, no verify. The scratch worktree is removed on exit and
// nothing outside .work/ is written (test dependencies are borrowed from the
// checkout's own node_modules by the usual upward lookup from .work/).
//
// This is a quick signal only: it does not replace `job.py revert-check`,
// which stays the reviewer's proof.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { parseSourceFile } from "./source-scan.mjs";

const HELP = `Usage: node scripts/revert-probe.mjs --base <ref> [--head <ref>]

Checks out <head> (default HEAD) in a scratch worktree under .work/, restores
every non-test file changed since the fork point (merge-base of <base> and
<head>) from that fork point, and runs only the changed test files with
\`npx vitest run\` (changed node:test files with \`node --test\`).

  RED: <n> failed, first: <test name and assertion>   (exit 0)
  NOT RED: the changed tests pass on the old code     (exit 1)
  INCONCLUSIVE: <reason>                               (exit 2, old code
                                                       does not load/compile)

This probe is a quick signal only; it does not replace
\`python3 tools/agents/job.py revert-check\`, which stays the reviewer's proof.`;

function parseArgs(argv) {
  let base = null;
  let head = "HEAD";
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") return { help: true };
    if (arg !== "--base" && arg !== "--head") throw new Error(`unknown argument: ${arg}`);
    const value = argv[++i];
    if (!value) throw new Error(`${arg} needs a ref`);
    if (arg === "--base") base = value;
    else head = value;
  }
  if (!base) throw new Error("--base <ref> is required");
  return { base, head };
}

// The default test-path rule (docs/agents/project.md, `test_paths` unset): a
// test, tests, spec or __tests__ folder at any depth, or a test-shaped file
// name (test_*, *_test.*, *.test.*, *.spec.*). This re-implements
// `is_test_path` in tools/agents/ticketlib/model.py, which `job.py
// revert-check` uses via `is_test_file`; if `test_paths` is ever set in
// docs/agents/project.json, this probe's file set will drift from that one
// until it learns to read it too. Keep the two in step.
const TEST_PARTS = new Set(["test", "tests", "spec", "__tests__"]);
const TEST_NAME = /^(test_.*|.*_test\..*|.*\.test\..*|.*\.spec\..*)$/;

function isTestPath(path) {
  const parts = path.split("/").filter(Boolean);
  if (parts.some((p) => TEST_PARTS.has(p.toLowerCase()))) return true;
  const name = (parts[parts.length - 1] || "").toLowerCase();
  return TEST_NAME.test(name);
}

function git(cwd, args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (r.error) throw new Error(`could not run git ${args[0]}: ${r.error.message}`);
  return r;
}

function gitOut(cwd, args) {
  const r = git(cwd, args);
  if (r.status !== 0) {
    const detail = (r.stderr || "").trim().split("\n")[0] || `git exited ${r.status}`;
    throw new Error(`git ${args.join(" ")} failed: ${detail}`);
  }
  return r.stdout;
}

function clip(text, limit = 240) {
  const one = text.split(/\s+/).join(" ").trim();
  return one.length <= limit ? one : `${one.slice(0, limit - 1)}…`;
}

function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return text.replace(/\x1b\[[0-9;]*m/g, "");
}

function resolveRef(repoRoot, ref) {
  const r = git(repoRoot, ["rev-parse", "--verify", `${ref}^{commit}`]);
  if (r.status !== 0) throw new Error(`cannot resolve ref ${ref}`);
  return r.stdout.trim();
}

function changedFiles(repoRoot, baseOid, headOid) {
  const out = gitOut(repoRoot, ["diff", "--name-status", "--no-renames", "-z", baseOid, headOid]);
  const tokens = out.split("\0");
  const changed = [];
  for (let i = 0; i + 1 < tokens.length; i += 2) {
    if (tokens[i]) changed.push({ status: tokens[i], path: tokens[i + 1] });
  }
  return changed;
}

function restoreBaseFiles(scratch, baseOid, changed) {
  for (const { status, path } of changed) {
    if (status === "A") {
      rmSync(join(scratch, path), { force: true });
    } else {
      const r = git(scratch, ["checkout", baseOid, "--", `:(literal)${path}`]);
      if (r.status !== 0) {
        const detail = (r.stderr || "").trim().split("\n")[0] || `git exited ${r.status}`;
        throw new Error(`could not restore ${path} from the base: ${detail}`);
      }
    }
  }
}

const BUILD_ERROR =
  /Cannot find module|does not provide an export|does not export|No such export|Failed to load url|Cannot find package|ERR_MODULE_NOT_FOUND|SyntaxError|error TS\d+|ENOENT|No test files found|Failed Suites/;
const ASSERTION = /AssertionError:|\bexpected\b[^\n]*\bto\b/;

function modifiersOf(node) {
  return ts.canHaveModifiers(node) ? (ts.getModifiers(node) ?? []) : [];
}

function bindingNames(name, out) {
  if (ts.isIdentifier(name)) out.add(name.text);
  else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name)) {
    for (const el of name.elements) {
      if (!ts.isOmittedExpression(el)) bindingNames(el.name, out);
    }
  }
}

// Exported names of a reverted source file, following re-exports
// (`export * from`, `export { x } from`) into the modules they name, or null
// when the file cannot be read. Parsed with the typescript package through
// the shared scripts/source-scan.mjs walker, like the other static checks.
function collectExports(scratch, relFile, visited = new Set()) {
  if (visited.has(relFile)) return new Set();
  visited.add(relFile);
  const path = join(scratch, relFile);
  if (!existsSync(path)) return null;
  const source = parseSourceFile(readFileSync(path, "utf8"), relFile);
  const names = new Set();
  for (const stmt of source.statements) {
    const mods = modifiersOf(stmt);
    if (ts.isExportDeclaration(stmt)) {
      if (stmt.moduleSpecifier) {
        const resolved = resolveImport(scratch, dirname(relFile), stmt.moduleSpecifier.text);
        const target = resolved ? collectExports(scratch, resolved, visited) : null;
        if (!stmt.exportClause) {
          if (target) for (const n of target) names.add(n);
        } else if (ts.isNamedExports(stmt.exportClause)) {
          for (const el of stmt.exportClause.elements) {
            const imported = el.propertyName ? el.propertyName.text : el.name.text;
            if (!target || target.has(imported)) names.add(el.name.text);
          }
        } else if (ts.isNamespaceExport(stmt.exportClause)) {
          names.add(stmt.exportClause.name.text);
        }
      } else if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
        for (const el of stmt.exportClause.elements) names.add(el.name.text);
      }
      continue;
    }
    if (ts.isExportAssignment(stmt)) {
      names.add("default");
      continue;
    }
    if (!mods.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) continue;
    if (mods.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) names.add("default");
    if (ts.isVariableStatement(stmt)) {
      for (const decl of stmt.declarationList.declarations) bindingNames(decl.name, names);
    } else if (
      (ts.isFunctionDeclaration(stmt) ||
        ts.isClassDeclaration(stmt) ||
        ts.isInterfaceDeclaration(stmt) ||
        ts.isTypeAliasDeclaration(stmt) ||
        ts.isEnumDeclaration(stmt)) &&
      stmt.name
    ) {
      names.add(stmt.name.text);
    }
  }
  return names;
}

function resolveImport(scratch, fromDir, spec) {
  const exts = [".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts"];
  const raw = join(fromDir, spec);
  const candidates = [raw];
  for (const ext of exts) candidates.push(raw + ext);
  const swapped = raw.replace(/\.(js|jsx|mjs|cjs)$/, "");
  if (swapped !== raw) for (const ext of exts) candidates.push(swapped + ext);
  for (const ext of exts) candidates.push(join(raw, `index${ext}`));
  for (const candidate of candidates) {
    const path = join(scratch, candidate);
    if (existsSync(path) && statSync(path).isFile()) return candidate;
  }
  return null;
}

// Vitest transpiles a missing named export to `undefined`, which reads as an
// assertion failure; the old code does not compile, so that is no proof. When
// a changed test imports a name (or a module) the reverted code does not
// provide, name it.
function findMissingImport(scratch, testFiles) {
  for (const testFile of testFiles) {
    const testPath = join(scratch, testFile);
    if (!existsSync(testPath)) continue;
    const source = parseSourceFile(readFileSync(testPath, "utf8"), testFile);
    for (const stmt of source.statements) {
      if (!ts.isImportDeclaration(stmt)) continue;
      const clause = stmt.importClause;
      if (!clause || clause.isTypeOnly) continue;
      const spec = stmt.moduleSpecifier.text;
      if (!spec.startsWith(".")) continue;
      const resolved = resolveImport(scratch, dirname(testFile), spec);
      if (!resolved) return { name: spec, spec, file: testFile, module: true };
      if (resolved.endsWith(".json")) continue;
      const exports = collectExports(scratch, resolved);
      if (!exports) continue;
      if (clause.name && !exports.has("default")) {
        return { name: "default", spec, file: resolved };
      }
      const bindings = clause.namedBindings;
      if (bindings && ts.isNamedImports(bindings)) {
        for (const el of bindings.elements) {
          if (el.isTypeOnly) continue;
          const imported = el.propertyName ? el.propertyName.text : el.name.text;
          if (!exports.has(imported)) return { name: imported, spec, file: resolved };
        }
      }
    }
  }
  return null;
}

function classifyVitest(status, output, scratch, testFiles) {
  if (status === 0) {
    return {
      code: 1,
      line: `NOT RED: the changed tests pass on the old code (${testFiles.join(", ")})`,
    };
  }
  const lines = output.split("\n");
  const failLines = lines.map((l, i) => ({ l, i })).filter(({ l }) => /^\s*FAIL\s+/.test(l));
  const assertionAt = lines.findIndex((l) => ASSERTION.test(l));
  // The reason line, skipping vitest's own "Failed Suites N" header.
  const buildAt = lines.findIndex((l) => BUILD_ERROR.test(l) && !/Failed Suites/.test(l));
  const failedSuites = output.match(/Failed Suites\s+(\d+)/);
  const suiteLoadFailed =
    (failedSuites && Number(failedSuites[1]) >= 1) ||
    failLines.some(({ l }) => /^\s*FAIL\s+.*\[/.test(l));

  if (suiteLoadFailed) {
    // A changed suite never loaded on the old code, whatever the others did:
    // a crash beside an assertion is not proof.
    const reason =
      buildAt !== -1 ? lines[buildAt] : (failLines.find(({ l }) => /\[/.test(l))?.l ?? "a changed suite failed to load");
    return { code: 2, line: `INCONCLUSIVE: ${clip(reason)}` };
  }
  if (assertionAt === -1 && buildAt !== -1) {
    return { code: 2, line: `INCONCLUSIVE: ${clip(lines[buildAt])}` };
  }
  if (assertionAt !== -1) {
    const missing = findMissingImport(scratch, testFiles);
    if (missing?.module) {
      return {
        code: 2,
        line: `INCONCLUSIVE: old code lacks imported module "${missing.spec}" (imported by ${missing.file})`,
      };
    }
    if (missing) {
      return {
        code: 2,
        line: `INCONCLUSIVE: old code lacks imported export "${missing.name}" from "${missing.spec}" (${missing.file})`,
      };
    }
    const summary = output.match(/^\s*Tests\s+.*?\b(\d+) failed/m);
    const failed = summary ? Number(summary[1]) : Math.max(failLines.length, 1);
    const first = failLines[0];
    const testName = first ? first.l.replace(/^\s*FAIL\s+/, "") : "";
    const nameOnly = testName.includes(">")
      ? testName.split(">").slice(1).join(">").trim()
      : testName;
    const assertion = clip(lines[assertionAt]);
    const shown = [nameOnly, assertion].filter(Boolean).join(" — ");
    return { code: 0, failed, shown, line: `RED: ${failed} failed, first: ${shown}` };
  }
  if (buildAt !== -1) {
    return { code: 2, line: `INCONCLUSIVE: ${clip(lines[buildAt])}` };
  }
  const shown = failLines[0]?.l || lines.filter((l) => l.trim()).at(-1) || "vitest failed";
  return { code: 2, line: `INCONCLUSIVE: vitest failed without an assertion or a load error: ${clip(shown)}` };
}

const NODE_ASSERTION = /AssertionError|ERR_ASSERTION|Expected values to be/;

function classifyNode(status, output, scratch, testFiles) {
  if (status === 0) {
    return {
      code: 1,
      line: `NOT RED: the changed tests pass on the old code (${testFiles.join(", ")})`,
    };
  }
  // A missing module/export fails to load under node too (a SyntaxError, not
  // an assertion), so it is never proof; name it like the vitest path does.
  const missing = findMissingImport(scratch, testFiles);
  if (missing?.module) {
    return {
      code: 2,
      line: `INCONCLUSIVE: old code lacks imported module "${missing.spec}" (imported by ${missing.file})`,
    };
  }
  if (missing) {
    return {
      code: 2,
      line: `INCONCLUSIVE: old code lacks imported export "${missing.name}" from "${missing.spec}" (${missing.file})`,
    };
  }
  const lines = output.split("\n");
  const assertionAt = lines.findIndex((l) => NODE_ASSERTION.test(l));
  const buildAt = lines.findIndex((l) => BUILD_ERROR.test(l) && !NODE_ASSERTION.test(l));
  if (assertionAt !== -1) {
    const summary = output.match(/^# fail (\d+)/m) || output.match(/fail (\d+)/);
    const failed = summary ? Number(summary[1]) : 1;
    // TAP prints `not ok 1 - <name>`; the spec reporter (piped output) prints
    // `✖ <name>`, with a duration after the name.
    const firstLine = lines.find((l) => /not ok\s+\d+\s+-/.test(l) || /✖/.test(l)) || "";
    const testName = firstLine
      .replace(/.*not ok\s+\d+\s+-\s*/, "")
      .replace(/^.*✖\s*/, "")
      .replace(/\s*\(\d+(\.\d+)?ms\)\s*$/, "")
      .trim();
    let assertion = clip(lines[assertionAt]);
    if (/Expected values to be/.test(lines[assertionAt])) {
      const next = lines.slice(assertionAt + 1).find((l) => l.trim() && !/^\s*code:/.test(l));
      if (next) assertion = clip(`${assertion} ${next.trim()}`);
    }
    const shown = [testName, assertion].filter(Boolean).join(" — ");
    return { code: 0, failed, shown, line: `RED: ${failed} failed, first: ${shown}` };
  }
  if (buildAt !== -1) {
    return { code: 2, line: `INCONCLUSIVE: ${clip(lines[buildAt])}` };
  }
  const shown = lines.find((l) => /not ok\s+\d+\s+-/.test(l) || /✖/.test(l)) || lines.filter((l) => l.trim()).at(-1) || "node --test failed";
  return { code: 2, line: `INCONCLUSIVE: node --test failed without an assertion or a load error: ${clip(shown)}` };
}

// Changed tests may split across both runners. An inconclusive group makes
// the whole probe inconclusive (a crash beside an assertion is not proof);
// otherwise any RED group is RED, and NOT RED names every file that ran.
function combineVerdicts(results, testFiles) {
  const inconclusive = results.find((r) => r.code === 2);
  if (inconclusive) return inconclusive;
  const reds = results.filter((r) => r.code === 0);
  if (reds.length > 0) {
    const failed = reds.reduce((sum, r) => sum + (r.failed || 1), 0);
    return { code: 0, line: `RED: ${failed} failed, first: ${reds[0].shown}` };
  }
  return {
    code: 1,
    line: `NOT RED: the changed tests pass on the old code (${testFiles.join(", ")})`,
  };
}

// A changed test file that uses node:test must run under `node --test` (the
// verify command's other runner); vitest's `include` may not cover it, and
// handing it to vitest would report a file that never ran as passing.
function isNodeTestFile(scratch, path) {
  const full = join(scratch, path);
  if (!existsSync(full)) return false;
  return /(?:from\s+|require\(\s*|import\s+)["']node:test["']/.test(readFileSync(full, "utf8"));
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${error.message}\n\n${HELP}`);
    process.exit(2);
  }
  if (args.help) {
    console.log(HELP);
    process.exit(0);
  }

  const repoRoot = gitOut(process.cwd(), ["rev-parse", "--show-toplevel"]).trim();
  let scratch = null;
  const cleanup = () => {
    if (!scratch) return;
    const gone = scratch;
    scratch = null;
    if (git(repoRoot, ["worktree", "remove", "--force", gone]).status !== 0) {
      rmSync(gone, { recursive: true, force: true });
      git(repoRoot, ["worktree", "prune"]);
    }
  };
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      cleanup();
      process.exit(signal === "SIGINT" ? 130 : 143);
    });
  }

  let verdict;
  try {
    const baseOid = resolveRef(repoRoot, args.base);
    const headOid = resolveRef(repoRoot, args.head);
    // Judge only this change: diff and restore from the fork point, not the
    // base tip, which may have moved ahead with other tickets after this
    // change branched (the same three-dot rule as `job.py revert-check`).
    const forkOid = gitOut(repoRoot, ["merge-base", baseOid, headOid]).trim();
    if (!forkOid) throw new Error(`no merge-base between ${args.base} and ${args.head}`);
    const changed = changedFiles(repoRoot, forkOid, headOid);
    const testFiles = changed
      .filter((c) => c.status !== "D" && isTestPath(c.path))
      .map((c) => c.path);
    const sourceChanged = changed.filter((c) => !isTestPath(c.path));
    if (testFiles.length === 0) {
      verdict = { code: 2, line: `INCONCLUSIVE: no changed test files to run between the fork point of ${args.base} and ${args.head}` };
    } else {
      mkdirSync(join(repoRoot, ".work"), { recursive: true });
      scratch = join(repoRoot, ".work", `revert-probe-${process.pid}`);
      const added = git(repoRoot, ["worktree", "add", "--detach", scratch, headOid]);
      if (added.status !== 0) {
        throw new Error(`could not create scratch worktree: ${(added.stderr || "").trim().split("\n")[0]}`);
      }
      restoreBaseFiles(scratch, forkOid, sourceChanged);
      const nodeFiles = testFiles.filter((f) => isNodeTestFile(scratch, f));
      const vitestFiles = testFiles.filter((f) => !nodeFiles.includes(f));
      const results = [];
      if (vitestFiles.length > 0) {
        const run = spawnSync("npx", ["vitest", "run", ...vitestFiles], { cwd: scratch, encoding: "utf8" });
        if (run.error) throw new Error(`could not run npx vitest: ${run.error.message}`);
        const output = stripAnsi(`${run.stdout || ""}\n${run.stderr || ""}`);
        results.push(classifyVitest(run.status ?? 1, output, scratch, vitestFiles));
      }
      if (nodeFiles.length > 0) {
        // Drop the outer test runner's context: inherited NODE_TEST_CONTEXT
        // makes a nested `node --test` skip its files and still exit 0.
        const env = { ...process.env };
        delete env.NODE_TEST_CONTEXT;
        const run = spawnSync("node", ["--test", ...nodeFiles], { cwd: scratch, encoding: "utf8", env });
        if (run.error) throw new Error(`could not run node --test: ${run.error.message}`);
        const output = stripAnsi(`${run.stdout || ""}\n${run.stderr || ""}`);
        results.push(classifyNode(run.status ?? 1, output, scratch, nodeFiles));
      }
      verdict = combineVerdicts(results, testFiles);
    }
  } catch (error) {
    verdict = { code: 2, line: `INCONCLUSIVE: ${clip(error.message)}` };
  } finally {
    cleanup();
  }
  console.log(verdict.line);
  process.exit(verdict.code);
}

main();
