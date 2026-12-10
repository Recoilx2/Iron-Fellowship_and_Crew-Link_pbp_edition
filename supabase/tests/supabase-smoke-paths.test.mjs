import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workflowPath = join(repo, ".github", "workflows", "supabase-smoke.yml");
const readWorkflow = () => readFileSync(workflowPath, "utf8");

// The workflow text between a job key (`  smoke:`) and the next job key.
function jobBlock(text, job) {
  const lines = text.split("\n");
  const start = lines.findIndex((l) => new RegExp(`^  ${job}:\\s*$`).test(l));
  assert.ok(start >= 0, `job ${job} missing from supabase-smoke.yml`);
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^  [A-Za-z0-9_-]+:\s*$/.test(l));
  return (end < 0 ? rest : rest.slice(0, end)).join("\n");
}

// Pull the `run: |` script of the job that decides whether app code changed
// out of the workflow, so the test runs the real matching logic rather than
// a copy of it. The script must keep the `id: filter` step shape.
function extractFilterScript(text) {
  const lines = text.split("\n");
  const idAt = lines.findIndex((l) => /^\s+id:\s*filter\s*$/.test(l));
  assert.ok(idAt >= 0, "workflow has no `id: filter` step deciding whether app code changed");
  let runAt = -1;
  let runIndent = 0;
  for (let i = idAt + 1; i < lines.length; i += 1) {
    const m = lines[i].match(/^(\s*)run:\s*\|\s*$/);
    if (m) {
      runAt = i;
      runIndent = m[1].length;
      break;
    }
    if (/^\s+- /.test(lines[i]) || /^\s+id:\s*/.test(lines[i])) break;
  }
  assert.ok(runAt >= 0, "the filter step has no `run: |` script to run");
  const body = [];
  for (let i = runAt + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === "") {
      body.push("");
      continue;
    }
    const indent = line.match(/^\s*/)[0].length;
    if (indent <= runIndent) break;
    body.push(line.slice(runIndent + 2));
  }
  return body.join("\n");
}

// Run the workflow's own filter script against a synthetic changed-file
// list (a stub `git` prints the list for any diff) and read its output.
function decidedApp(changedFiles) {
  const script = extractFilterScript(readWorkflow());
  const dir = mkdtempSync(join(tmpdir(), "supabase-smoke-paths-"));
  try {
    const bin = join(dir, "bin");
    mkdirSync(bin, { recursive: true });
    const gitStub = join(bin, "git");
    writeFileSync(gitStub, '#!/bin/sh\ncat "$CHANGED_FILES"\n');
    chmodSync(gitStub, 0o755);
    const changedPath = join(dir, "changed.txt");
    writeFileSync(changedPath, changedFiles.length ? `${changedFiles.join("\n")}\n` : "");
    const scriptPath = join(dir, "filter.sh");
    writeFileSync(scriptPath, script);
    const outPath = join(dir, "github-output.txt");
    writeFileSync(outPath, "");
    execFileSync("bash", [scriptPath], {
      cwd: repo,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        CHANGED_FILES: changedPath,
        GITHUB_OUTPUT: outPath,
        BASE_SHA: "base0000",
        HEAD_SHA: "head1111",
      },
    });
    const out = readFileSync(outPath, "utf8");
    const m = out.match(/^app=(true|false)$/m);
    assert.ok(m, `filter script wrote no app=true/false output (got: ${out || "(empty)"})`);
    return m[1] === "true";
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("supabase-smoke stack jobs skip when no app code changed", () => {
  it("reports every job on every pull request (no workflow-level path filter)", () => {
    assert.ok(existsSync(workflowPath), "workflow missing");
    const text = readWorkflow();
    const trigger = text.match(/^on:\n([\s\S]*?)^# A newer push/m);
    assert.ok(trigger, "no pull_request trigger found");
    assert.match(trigger[1], /pull_request:/, "does not trigger on pull_request");
    assert.doesNotMatch(
      trigger[1],
      /^\s+paths:/m,
      "a workflow-level paths filter would stop the jobs reporting at all",
    );
  });

  it("keeps the stack job names and gates each on the changes job", () => {
    const text = readWorkflow();
    const changes = jobBlock(text, "changes");
    assert.match(changes, /outputs:\s*\n\s+app:/, "changes job exposes no app output");
    for (const job of ["smoke", "live", "e2e"]) {
      const block = jobBlock(text, job);
      assert.match(block, /needs:\s*changes\b/, `${job} does not need the changes job`);
      assert.match(
        block,
        /if:\s*needs\.changes\.outputs\.app\s*==\s*'true'/,
        `${job} does not skip when the changes job reports no app code`,
      );
    }
    // The cheap static job stays unconditional, so its checks still run (and
    // still guard this logic) on a docs-only change.
    assert.doesNotMatch(
      jobBlock(text, "static"),
      /needs\.changes\.outputs\.app/,
      "static job should keep running on every pull request",
    );
  });

  it("skips the stack jobs for a docs- or tooling-only change", () => {
    for (const files of [
      ["README.md"],
      ["docs/agents/contract.md"],
      ["tools/agents/ticket.py"],
      [".agents/skills/bt-work/SKILL.md"],
      [".github/workflows/verify.yml"],
      [".github/workflows/agents-contract.yml"],
      ["skills-lock.json"],
      ["docs/research/smallest-supabase-stack.md", "tools/agents/ticket.py"],
      [],
    ]) {
      assert.equal(decidedApp(files), false, `should skip for ${files.join(", ") || "(no files)"}`);
    }
  });

  it("runs the stack jobs for a change under src or supabase", () => {
    for (const files of [
      ["src/App.tsx"],
      ["supabase/tests/supabase-smoke-paths.test.mjs"],
      ["docs/agents/contract.md", "supabase/migrations/20260101000000_example.sql"],
    ]) {
      assert.equal(decidedApp(files), true, `should run for ${files.join(", ")}`);
    }
  });

  it("runs the stack jobs for the other app paths the ticket names", () => {
    for (const file of [
      "e2e/home.spec.ts",
      "public/favicon.ico",
      "index.html",
      "package.json",
      "package-lock.json",
      "vite.config.ts",
      "vitest.config.ts",
      "playwright.config.ts",
      "tsconfig.json",
      "tsconfig.e2e.json",
      "tsconfig.node.json",
      ".github/workflows/supabase-smoke.yml",
    ]) {
      assert.equal(decidedApp([file]), true, `should run for ${file}`);
    }
  });
});

describe("ticket.py merge treats a skipped check as passing", () => {
  it("failing_checks ignores the skipping bucket but still blocks fail and pending", () => {
    const dir = mkdtempSync(join(tmpdir(), "supabase-smoke-merge-"));
    try {
      const scriptPath = join(dir, "check_merge.py");
      writeFileSync(
        scriptPath,
        [
          "import json, sys",
          "sys.path.insert(0, sys.argv[1])",
          "from ticketlib.merge import failing_checks",
          "class R:",
          "    def __init__(self, checks): self.checks = checks",
          "    def run_result(self, cmd): return (0, json.dumps(self.checks), '')",
          "class Ctx: pass",
          "def run(checks):",
          "    ctx = Ctx(); ctx.r = R(checks); return failing_checks(ctx, 123)",
          "print(json.dumps({",
          "    'skipped': run([{'name': 'smoke', 'bucket': 'skipping'}, {'name': 'live', 'bucket': 'pass'}]),",
          "    'failed': run([{'name': 'smoke', 'bucket': 'fail'}]),",
          "    'pending': run([{'name': 'live', 'bucket': 'pending'}]),",
          "}))",
          "",
        ].join("\n"),
      );
      const out = execFileSync("python3", [scriptPath, join(repo, "tools", "agents")], {
        cwd: repo,
        encoding: "utf8",
      });
      const result = JSON.parse(out.trim().split("\n").pop());
      assert.deepEqual(result.skipped, [], "a skipped stack check blocked the merge");
      assert.deepEqual(result.failed, ["smoke (fail)"], "a failed check no longer blocks the merge");
      assert.deepEqual(result.pending, ["live (pending)"], "a pending check no longer blocks the merge");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
