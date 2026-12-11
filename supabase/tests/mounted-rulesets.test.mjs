import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const dir = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(dir, p), "utf8");
const exists = (p) => existsSync(join(dir, p));

function serviceBlock(text, name) {
  const m = text.match(new RegExp(`^  ${name}:\\s*$`, "m"));
  assert.ok(m, `service ${name} missing`);
  const after = text.slice(m.index + m[0].length);
  const next = after.search(/^  [a-z][a-z-]*:\s*$/m);
  return next === -1 ? after : after.slice(0, next);
}

describe("config-file rulesets join the catalogue (#291)", () => {
  it("mounts the rulesets config into the migrate service", () => {
    const migrate = serviceBlock(read("docker-compose.yml"), "migrate");
    assert.ok(
      migrate.includes("${RULESETS_CONFIG_DIR:-./site/config}"),
      "migrate does not mount the per-copy rulesets config directory",
    );
    assert.ok(
      migrate.includes(":/config:ro"),
      "migrate does not mount the rulesets config read-only at /config",
    );
  });

  it("upserts only mounted rows, and only when the name changed", () => {
    const apply = read("migrate/apply.sh");
    assert.ok(
      /public\.rulesets\.source\s*=\s*'mounted'/.test(apply),
      "upsert update does not guard on source = 'mounted'",
    );
    assert.ok(
      apply.includes("IS DISTINCT FROM EXCLUDED.name"),
      "upsert does not limit writes to a changed name",
    );
    assert.ok(
      apply.includes("ON CONFLICT (id) DO UPDATE"),
      "mounted ruleset row is not upserted on conflict",
    );
  });

  it("logs and skips a bad manifest, but fails the start on a failed write", () => {
    const apply = read("migrate/apply.sh");
    assert.ok(
      apply.includes("bad manifest"),
      "a bad manifest is not logged and skipped separately from a failed write",
    );
    assert.ok(
      !/EXCEPTION WHEN OTHERS THEN\s+RAISE NOTICE 'migrate: mounted ruleset row not synced/.test(
        apply,
      ),
      "a failed write is swallowed as a notice, so the stack starts with no mounted row",
    );
    assert.ok(
      apply.includes(
        "RAISE EXCEPTION 'migrate: mounted ruleset row not synced",
      ),
      "a failed write does not fail the stack start",
    );
  });

  it("skips a manifest id that matches a built-in, with a log line", () => {
    const apply = read("migrate/apply.sh");
    assert.ok(
      apply.includes("matches a built-in"),
      "built-in id collision is not logged as skipped",
    );
    assert.ok(
      /'builtin'/.test(apply),
      "upsert does not check for a built-in row with the manifest id",
    );
  });

  it("ships the example config-file ruleset in the default config folder", () => {
    const manifest = JSON.parse(read("site/config/rulesets/manifest.json"));
    const ref = manifest.ruleset;
    assert.ok(ref, "default manifest names no ruleset");
    assert.equal(ref.id, "frontier");
    assert.equal(ref.type, "ruleset");
    assert.equal(ref.path, "/config/rulesets/frontier.json");
    assert.equal(
      ref.replacesBase,
      undefined,
      "default manifest still replaces the base",
    );
    assert.ok(
      manifest.expansions.some((e) => e.id === "mounted_e2e"),
      "default manifest lost the mounted expansion",
    );

    const pkg = JSON.parse(read("site/config/rulesets/frontier.json"));
    assert.equal(pkg._id, ref.id);
    assert.equal(
      pkg.moves.frontier_moves.contents.swear_an_oath.name,
      "Swear a Frontier Oath",
      "example config-file ruleset has no move to show in a campaign",
    );
    assert.deepEqual(pkg["x-mechanics"].progressTracks, [
      "Oath",
      "Trail",
      "Peril",
    ]);
  });

  it("removes the replacement config folder and its browser test", () => {
    assert.ok(
      !exists("site/config-replacement"),
      "site/config-replacement still exists",
    );
    assert.ok(
      !exists("../e2e/rulesets-replacement.spec.ts"),
      "replace-the-base browser test still exists",
    );
  });
});
