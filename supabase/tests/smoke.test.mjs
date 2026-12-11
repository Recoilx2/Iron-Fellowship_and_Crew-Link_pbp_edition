import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, accessSync, constants } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const sup = join(repo, "supabase");
const read = (p) => readFileSync(p, "utf8");
const isExec = (p) => {
  accessSync(p, constants.X_OK);
  return true;
};

describe("smoke test", () => {
  const smoke = join(sup, "tests", "smoke.sh");

  it("script exists and is executable", () => {
    assert.ok(existsSync(smoke), "tests/smoke.sh missing");
    assert.ok(isExec(smoke), "tests/smoke.sh not executable");
  });

  it("starts the one stack copy from the template", () => {
    const text = read(smoke);
    assert.ok(text.includes("docker-compose.yml"), "does not use the template compose file");
    assert.ok(!text.includes("starforged"), "a second copy is still started");
    assert.equal((text.match(/up -d/g) ?? []).length, 1, "does not start exactly one copy");
  });

  it("checks health through the gateway and cleans up", () => {
    const text = read(smoke);
    for (const endpoint of ["auth/v1/health", "rest/v1/", "storage/v1/", "functions/v1/", "hocuspocus/"]) {
      assert.ok(text.includes(endpoint), `no check for ${endpoint}`);
    }
    // The gateway's OpenAPI route only admits the service key.
    assert.ok(text.includes("SERVICE_ROLE_KEY"), "rest probe does not use the service key");
    assert.ok(/realtime.*health|health.*realtime/i.test(text), "no realtime health check");
    assert.ok(/migrate/.test(text), "no migration check");
    assert.ok(/trap|CLEANUP/.test(text), "no cleanup handling");
    assert.ok(/^set -euo? pipefail/m.test(text), "not fail-fast");
  });
});

describe("ci workflow", () => {
  const workflow = join(repo, ".github", "workflows", "supabase-smoke.yml");

  it("runs the smoke test on every pull request", () => {
    assert.ok(existsSync(workflow), "workflow missing");
    const text = read(workflow);
    assert.ok(/pull_request/.test(text), "does not trigger on pull_request");
    assert.ok(text.includes("smoke.sh"), "does not run the smoke test");
    const job = text.slice(text.search(/^  smoke:/m), text.search(/^  live:/m));
    assert.ok(job.length > 0, "smoke job missing");
    assert.equal(
      (job.match(/gen-env\.py/g) ?? []).length,
      1,
      "smoke job does not generate exactly one env file",
    );
    assert.ok(
      !job.includes("ironsworn") && !job.includes("starforged"),
      "smoke job still starts both copies",
    );
  });
});

describe("operator docs", () => {
  it("README documents start, backup, restore and admin", () => {
    const path = join(sup, "README.md");
    assert.ok(existsSync(path), "supabase/README.md missing");
    const text = read(path).toLowerCase();
    for (const topic of ["ruleset", "backup", "restore", "psql", "studio"]) {
      assert.ok(text.includes(topic), `README does not document ${topic}`);
    }
  });
});
