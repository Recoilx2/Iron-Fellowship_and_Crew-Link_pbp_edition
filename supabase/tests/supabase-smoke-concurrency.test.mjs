import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const workflow = join(repo, ".github", "workflows", "supabase-smoke.yml");

describe("supabase-smoke workflow concurrency", () => {
  it("cancels an outdated run when a PR gets a newer push", () => {
    assert.ok(existsSync(workflow), "workflow missing");
    const text = readFileSync(workflow, "utf8");
    assert.match(
      text,
      /^concurrency:\n\s+group: supabase-smoke-\$\{\{ github\.event\.pull_request\.number \}\}\n\s+cancel-in-progress: true$/m,
      "supabase-smoke.yml has no per-PR concurrency group with cancel-in-progress",
    );
  });
});
