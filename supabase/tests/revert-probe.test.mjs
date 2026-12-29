import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const probePath = join(repoRoot, "scripts", "revert-probe.mjs");

const gitEnv = {
  ...process.env,
  GIT_AUTHOR_NAME: "Revert Probe Test",
  GIT_AUTHOR_EMAIL: "revert-probe@example.com",
  GIT_COMMITTER_NAME: "Revert Probe Test",
  GIT_COMMITTER_EMAIL: "revert-probe@example.com",
};

function git(dir, args) {
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf8", env: gitEnv });
  assert.equal(r.status, 0, `git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

function write(dir, rel, content) {
  const path = join(dir, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function testSource(body) {
  return `import { describe, it, expect } from "vitest";\n${body}\n`;
}

// A temporary repo: `src/foo.js` on the base commit, one head commit with
// `headFoo` and a test for it. node_modules is borrowed from this repo so
// `npx vitest` in the probe's scratch worktree finds the installed vitest.
function buildRepo({
  baseFoo = "export const value = 1;\n",
  headFoo,
  test,
  baseFiles = {},
  headFiles = {},
  deleteFiles = [],
}) {
  const dir = mkdtempSync(join(tmpdir(), "revert-probe-"));
  git(dir, ["init", "-q"]);
  write(dir, "package.json", '{\n  "name": "revert-probe-fixture",\n  "private": true,\n  "type": "module"\n}\n');
  write(dir, ".gitignore", "node_modules/\n.work/\n");
  write(dir, "src/foo.js", baseFoo);
  for (const [rel, content] of Object.entries(baseFiles)) write(dir, rel, content);
  symlinkSync(join(repoRoot, "node_modules"), join(dir, "node_modules"), "dir");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "base"]);
  const base = git(dir, ["rev-parse", "HEAD"]);
  write(dir, "src/foo.js", headFoo);
  if (test) write(dir, "src/foo.test.js", test);
  for (const [rel, content] of Object.entries(headFiles)) write(dir, rel, content);
  for (const rel of deleteFiles) rmSync(join(dir, rel), { force: true });
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "head"]);
  const head = git(dir, ["rev-parse", "HEAD"]);
  return { dir, base, head };
}

function runProbe(repo) {
  const r = spawnSync("node", [probePath, "--base", repo.base, "--head", repo.head], {
    cwd: repo.dir,
    encoding: "utf8",
    env: gitEnv,
  });
  assert.equal(r.error, undefined, `probe did not run: ${r.error}`);
  const out = `${r.stdout}\n${r.stderr}`;
  assert.ok(!git(repo.dir, ["worktree", "list"]).includes(".work/revert-probe-"),
    "the probe's scratch worktree is still registered after the run");
  return { status: r.status, out };
}

describe("scripts/revert-probe.mjs", () => {
  it("prints RED and exits 0 when the changed test fails on the old code", () => {
    const repo = buildRepo({
      headFoo: "export const value = 2;\n",
      test: testSource(`
import { value } from "./foo.js";
describe("foo", () => {
  it("is two", () => {
    expect(value).toBe(2);
  });
});
`),
    });
    try {
      const { status, out } = runProbe(repo);
      assert.equal(status, 0, out);
      assert.match(out, /^RED: 1 failed, first: .*is two.*expected 1 to be 2/m, out);
    } finally {
      rmSync(repo.dir, { recursive: true, force: true });
    }
  });

  it("prints NOT RED and exits 1 when the changed test passes on the old code", () => {
    const repo = buildRepo({
      headFoo: "export const value = 2;\n",
      test: testSource(`
import { value } from "./foo.js";
describe("foo", () => {
  it("is at least one", () => {
    expect(value).toBeGreaterThanOrEqual(1);
  });
});
`),
    });
    try {
      const { status, out } = runProbe(repo);
      assert.equal(status, 1, out);
      assert.match(out, /^NOT RED: the changed tests pass on the old code/m, out);
      assert.ok(out.includes("src/foo.test.js"), `output does not name the test file: ${out}`);
    } finally {
      rmSync(repo.dir, { recursive: true, force: true });
    }
  });

  it("prints INCONCLUSIVE and exits 2 when the old code lacks an imported export", () => {
    const repo = buildRepo({
      headFoo: "export const value = 1;\nexport const extra = 9;\n",
      test: testSource(`
import { extra } from "./foo.js";
describe("foo", () => {
  it("has extra", () => {
    expect(extra).toBe(9);
  });
});
`),
    });
    try {
      const { status, out } = runProbe(repo);
      assert.equal(status, 2, out);
      assert.match(out, /^INCONCLUSIVE: .*extra/m, out);
    } finally {
      rmSync(repo.dir, { recursive: true, force: true });
    }
  });

  it("prints RED when an imported async function changes", () => {
    const repo = buildRepo({
      baseFoo: "export async function get() { return 1; }\n",
      headFoo: "export async function get() { return 2; }\n",
      test: testSource(`
import { get } from "./foo.js";
describe("foo", () => {
  it("is two", async () => {
    expect(await get()).toBe(2);
  });
});
`),
    });
    try {
      const { status, out } = runProbe(repo);
      assert.equal(status, 0, out);
      assert.match(out, /^RED: 1 failed, first: .*is two.*expected 1 to be 2/m, out);
    } finally {
      rmSync(repo.dir, { recursive: true, force: true });
    }
  });

  it("prints INCONCLUSIVE when the old barrel does not re-export the imported name", () => {
    const repo = buildRepo({
      baseFoo: 'export * from "./b.js";\n',
      headFoo: 'export * from "./b.js";\n',
      baseFiles: { "src/b.js": "export const value = 1;\n" },
      headFiles: { "src/b.js": "export const value = 1;\nexport const extra = 9;\n" },
      test: testSource(`
import { extra } from "./foo.js";
describe("foo", () => {
  it("has extra", () => {
    expect(extra).toBe(9);
  });
});
`),
    });
    try {
      const { status, out } = runProbe(repo);
      assert.equal(status, 2, out);
      assert.match(out, /^INCONCLUSIVE: .*extra/m, out);
    } finally {
      rmSync(repo.dir, { recursive: true, force: true });
    }
  });

  it("prints INCONCLUSIVE when one changed suite cannot load beside an asserting failure", () => {
    const repo = buildRepo({
      headFoo: "export const value = 2;\n",
      headFiles: {
        "src/newmod.js": "export const nine = 9;\n",
        "src/bar.test.js": testSource(`
import { nine } from "./newmod.js";
describe("bar", () => {
  it("is nine", () => {
    expect(nine).toBe(9);
  });
});
`),
      },
      test: testSource(`
import { value } from "./foo.js";
describe("foo", () => {
  it("is two", () => {
    expect(value).toBe(2);
  });
});
`),
    });
    try {
      const { status, out } = runProbe(repo);
      assert.equal(status, 2, out);
      assert.match(out, /^INCONCLUSIVE: .*newmod/m, out);
    } finally {
      rmSync(repo.dir, { recursive: true, force: true });
    }
  });

  it("does not run a deleted test file", () => {
    const repo = buildRepo({
      headFoo: "export const value = 2;\n",
      baseFiles: { "src/foo.test.js": testSource(`
import { value } from "./foo.js";
describe("foo", () => {
  it("is one", () => {
    expect(value).toBe(1);
  });
});
`) },
      deleteFiles: ["src/foo.test.js"],
    });
    try {
      const { status, out } = runProbe(repo);
      assert.equal(status, 2, out);
      assert.match(out, /^INCONCLUSIVE: .*no changed test files/m, out);
    } finally {
      rmSync(repo.dir, { recursive: true, force: true });
    }
  });
});
