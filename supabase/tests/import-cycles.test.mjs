import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const repoDir = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

// A runtime import cycle in the data layer (`src/api-calls`) or the stores
// (`src/stores`) is a latent start-up crash: the first top-level use of an
// imported constant hits the temporal dead zone. The incident that caused
// this check: PR #471 (ticket #469) made the world row mapping and the Note
// document module import each other
// (`world/_getRef.ts` -> `notes/noteDocument.ts` -> `world/listenToWorld.ts`
// -> `world/_getRef.ts`); nothing in verify noticed, it shipped to prod, and
// cleanup #474 removed it. This test parses every non-test `.ts`/`.tsx` file
// under `src` with the installed `typescript` package (no new dependency),
// skips type-only imports, resolves relative and `baseUrl` (`src`) paths,
// and fails when a strongly connected group (a cycle) includes a file under
// `api-calls` or `stores`. Component cycles stay out of scope, and edges
// leaving `src` are dropped, so a cycle routed through a file outside
// `src` (e.g. `supabase/functions/...`) would not be seen.

function listSourceFiles(srcDir) {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry.name) && !isTestPath(path, srcDir)) out.push(path);
    }
  };
  walk(srcDir);
  return out.sort();
}

function isTestPath(path, srcDir) {
  const rel = relative(srcDir, path);
  return /\.(test|spec)\.[tj]sx?$/.test(rel) || rel.split(sep).includes("__tests__");
}

function resolveSpecifier(fromFile, spec, srcDir, fileSet) {
  let base;
  if (spec.startsWith(".")) base = resolve(dirname(fromFile), spec);
  else if (isAbsolute(spec)) return null;
  else base = resolve(srcDir, spec);
  const candidates = [base];
  if (/\.(js|mjs|cjs)$/.test(base)) {
    candidates.push(base.replace(/\.(js|mjs|cjs)$/, ".ts"), base.replace(/\.(js|mjs|cjs)$/, ".tsx"));
  }
  if (base.endsWith(".jsx")) candidates.push(base.replace(/\.jsx$/, ".tsx"), base.replace(/\.jsx$/, ".ts"));
  if (/\.(ts|tsx)$/.test(base)) candidates.push(base.replace(/\.tsx$/, ".ts"));
  for (const ext of [".ts", ".tsx"]) candidates.push(base + ext);
  for (const ext of [".ts", ".tsx"]) candidates.push(join(base, "index" + ext));
  for (const c of candidates) {
    const r = resolve(c);
    if (fileSet.has(r)) return r;
  }
  return null;
}

function onlyTypeSpecifiers(elements) {
  return elements.length > 0 && elements.every((e) => e.isTypeOnly);
}

function runtimeSpecifiers(text, file) {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const specs = [];
  const visit = (node) => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause;
      const allTypeOnly =
        !clause?.name &&
        clause?.namedBindings && ts.isNamedImports(clause.namedBindings) &&
        onlyTypeSpecifiers(clause.namedBindings.elements);
      if (!clause?.isTypeOnly && !allTypeOnly) specs.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      const allTypeOnly =
        node.exportClause && ts.isNamedExports(node.exportClause) &&
        onlyTypeSpecifiers(node.exportClause.elements);
      if (!node.isTypeOnly && !allTypeOnly) specs.push(node.moduleSpecifier.text);
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      if (!node.isTypeOnly) specs.push(node.moduleReference.expression.text);
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [arg] = node.arguments;
      if (arg && ts.isStringLiteral(arg)) specs.push(arg.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return specs;
}

function stronglyConnected(graph) {
  const nodes = [...graph.keys()];
  const adjacency = new Map(nodes.map((n) => [n, [...(graph.get(n) ?? [])].sort()]));
  const visited = new Set();
  const order = [];
  for (const start of nodes) {
    if (visited.has(start)) continue;
    visited.add(start);
    const stack = [[start, 0]];
    while (stack.length) {
      const frame = stack[stack.length - 1];
      const neighbours = adjacency.get(frame[0]);
      if (frame[1] < neighbours.length) {
        const next = neighbours[frame[1]++];
        if (!visited.has(next)) {
          visited.add(next);
          stack.push([next, 0]);
        }
      } else {
        order.push(frame[0]);
        stack.pop();
      }
    }
  }
  const reversed = new Map(nodes.map((n) => [n, []]));
  for (const [from, tos] of graph) {
    for (const to of tos) if (reversed.has(to)) reversed.get(to).push(from);
  }
  const seen = new Set();
  const groups = [];
  for (let i = order.length - 1; i >= 0; i--) {
    const start = order[i];
    if (seen.has(start)) continue;
    seen.add(start);
    const group = [];
    const stack = [start];
    while (stack.length) {
      const node = stack.pop();
      group.push(node);
      for (const next of reversed.get(node) ?? []) {
        if (!seen.has(next)) {
          seen.add(next);
          stack.push(next);
        }
      }
    }
    groups.push(group);
  }
  return groups;
}

function findDataLayerCycles(srcDir) {
  const files = listSourceFiles(srcDir).map((p) => resolve(p));
  const fileSet = new Set(files);
  const graph = new Map();
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    const specs = runtimeSpecifiers(text, file);
    const edges = new Set();
    for (const spec of specs) {
      const target = resolveSpecifier(file, spec, srcDir, fileSet);
      if (target) edges.add(target);
    }
    graph.set(file, edges);
  }
  const posixRel = (p) => relative(srcDir, p).split(sep).join("/");
  const cycles = stronglyConnected(graph)
    .filter((group) => group.length > 1 || graph.get(group[0])?.has(group[0]))
    .map((group) => group.map(posixRel).sort())
    .filter((group) => group.some((p) => p.startsWith("api-calls/") || p.startsWith("stores/")))
    .sort((a, b) => a.join("\n").localeCompare(b.join("\n")));
  return cycles;
}

function plant(files) {
  const root = mkdtempSync(join(tmpdir(), "import-cycles-"));
  const src = join(root, "src");
  for (const [rel, text] of Object.entries(files)) {
    const path = join(src, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return { root, src };
}

describe("runtime import cycles in the data layer and stores", () => {
  it("fails on a planted two-file runtime cycle", () => {
    // One edge is relative, the other goes through the `baseUrl` (`src`)
    // the way most of `src` imports the data layer.
    const { root, src } = plant({
      "api-calls/a.ts": 'import { b } from "api-calls/b";\nexport const a = () => b;\n',
      "api-calls/b.ts": 'import { a } from "./a";\nexport const b = () => a;\n',
    });
    try {
      assert.deepEqual(findDataLayerCycles(src), [["api-calls/a.ts", "api-calls/b.ts"]]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fails on a planted two-file runtime cycle in the stores", () => {
    const { root, src } = plant({
      "stores/a.ts": 'import { b } from "./b";\nexport const a = () => b;\n',
      "stores/b.ts": 'import { a } from "./a";\nexport const b = () => a;\n',
    });
    try {
      assert.deepEqual(findDataLayerCycles(src), [["stores/a.ts", "stores/b.ts"]]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("passes when one of the imports is type-only", () => {
    const { root, src } = plant({
      "api-calls/a.ts": 'import { b } from "./b";\nexport const a = () => b;\nexport type A = "a";\n',
      "api-calls/b.ts": 'import type { A } from "./a";\nexport const b = (x: A) => x;\n',
    });
    try {
      assert.deepEqual(findDataLayerCycles(src), []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("passes when the only imported specifier is an inline type", () => {
    const { root, src } = plant({
      "api-calls/a.ts": 'import { b } from "./b";\nexport const a = () => b;\nexport type A = "a";\n',
      "api-calls/b.ts": 'import { type A } from "./a";\nexport const b = (x: A) => x;\n',
    });
    try {
      assert.deepEqual(findDataLayerCycles(src), []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fails when a type specifier rides along with a runtime default import", () => {
    const { root, src } = plant({
      "api-calls/a.ts": 'import def, { type B } from "./b";\nexport const a = () => def;\nexport type A = B;\n',
      "api-calls/b.ts": 'import { a } from "./a";\nexport default () => a;\nexport type B = "b";\n',
    });
    try {
      assert.deepEqual(findDataLayerCycles(src), [["api-calls/a.ts", "api-calls/b.ts"]]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("passes on a cycle outside the data layer and stores", () => {
    const { root, src } = plant({
      "components/a.ts": 'import { b } from "./b";\nexport const a = () => b;\n',
      "components/b.ts": 'import { a } from "./a";\nexport const b = () => a;\n',
    });
    try {
      assert.deepEqual(findDataLayerCycles(src), []);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fails on the incident's three-file cycle replayed in a temporary tree", () => {
    const { root, src } = plant({
      "api-calls/world/_getRef.ts":
        'import { worldDescriptionSeedBytes } from "api-calls/notes/noteDocument";\nexport const WORLDS_TABLE = "worlds";\nexport const seed = (d: string) => worldDescriptionSeedBytes(d);\n',
      "api-calls/notes/noteDocument.ts":
        'import { listenToWorld } from "api-calls/world/listenToWorld";\nexport const worldDescriptionSeedBytes = (d: string) => d;\nexport const follow = () => listenToWorld;\n',
      "api-calls/world/listenToWorld.ts":
        'import { WORLDS_TABLE } from "./_getRef";\nexport const listenToWorld = () => WORLDS_TABLE;\n',
    });
    try {
      assert.deepEqual(findDataLayerCycles(src), [
        ["api-calls/notes/noteDocument.ts", "api-calls/world/_getRef.ts", "api-calls/world/listenToWorld.ts"],
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fails on a cycle through a folder's index barrel", () => {
    const { root, src } = plant({
      "api-calls/a.ts": 'import { b } from "./dir";\nexport const a = () => b;\n',
      "api-calls/dir/index.ts": 'import { a } from "../a";\nexport const b = () => a;\n',
    });
    try {
      assert.deepEqual(findDataLayerCycles(src), [["api-calls/a.ts", "api-calls/dir/index.ts"]]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("fails on a file that imports itself", () => {
    const { root, src } = plant({
      "stores/a.ts": 'import { a } from "./a";\nexport const a = () => a;\n',
    });
    try {
      assert.deepEqual(findDataLayerCycles(src), [["stores/a.ts"]]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("passes on this repo's src", () => {
    const srcDir = join(repoDir, "src");
    const scanned = listSourceFiles(srcDir);
    assert.ok(scanned.length > 0, "no source files found to scan");
    assert.ok(
      scanned.some((p) => relative(srcDir, p).startsWith(`api-calls${sep}`)) &&
        scanned.some((p) => relative(srcDir, p).startsWith(`stores${sep}`)),
      "scan found no data-layer or store files",
    );
    const cycles = findDataLayerCycles(srcDir);
    assert.deepEqual(
      cycles,
      [],
      `runtime import cycle(s) touching src/api-calls or src/stores:\n${cycles.map((c) => c.join(" -> ")).join("\n")}`,
    );
  });

  it("runs in the supabase-smoke static job, after dependencies are installed", () => {
    // That job also runs this suite without a stack; it must install deps
    // first or this file's `typescript` import fails there (PR #515 review).
    const workflow = readFileSync(
      join(repoDir, ".github", "workflows", "supabase-smoke.yml"),
      "utf8",
    );
    const start = workflow.indexOf("\n  static:");
    const end = workflow.indexOf("\n  smoke:");
    assert.ok(start >= 0 && end > start, "no static job in supabase-smoke.yml");
    const staticJob = workflow.slice(start, end);
    const install = staticJob.indexOf("npm ci");
    const run = staticJob.indexOf('node --test "supabase/tests/*.test.mjs"');
    assert.ok(install >= 0, "static job does not install dependencies");
    assert.ok(run > install, "static job runs the node tests before installing dependencies");
  });
});
