import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { rulesetCheckReport } from "../rulesetCheck";

// Seam under test (#1389, task 4): `npm run ruleset:check <file>`. The report
// function is the same check as import, as lines for a terminal; the script
// runs it under plain Node and sets the exit code. Fixtures are small
// invented rulesets in ./fixtures/rulesetCheck, one problem each.

const fixtureDir = fileURLToPath(
  new URL("./fixtures/rulesetCheck/", import.meta.url),
);
const script = fileURLToPath(
  new URL("../../../scripts/ruleset-check.mjs", import.meta.url),
);

function fixturePath(name: string): string {
  return join(fixtureDir, name);
}

const problemFixtures: [string, string[]][] = [
  [
    "unknown-asset.ruleset.json",
    ['settings.advancement[1].from[1]: unknown asset "asset:trail_craft/path/missing"'],
  ],
  [
    "self-from.ruleset.json",
    ["settings.advancement[0].from[0]: an asset cannot advance from itself"],
  ],
  [
    "duplicate-asset.ruleset.json",
    [
      'settings.advancement[1].asset: "asset:trail_craft/path/ranger" is already advanced into by settings.advancement[0]',
    ],
  ],
  [
    "cycle.ruleset.json",
    [
      'settings.advancement[0]: cycle, these assets advance from one another: "asset:trail_craft/path/ranger", "asset:trail_craft/path/scout"',
    ],
  ],
  [
    "count-too-high.ruleset.json",
    ["settings.advancement[0].count: must be a whole number from 1 to 1"],
  ],
  [
    "xp-out-of-range.ruleset.json",
    ["settings.advancement[0].xp: must be a whole number from 0 to 100"],
  ],
  [
    "unknown-key.ruleset.json",
    [
      "settings.advancement[0].cost: unknown key (an entry has asset, from, count and xp)",
    ],
  ],
  [
    "bad-datasworn.ruleset.json",
    [
      "Invalid Datasworn ruleset: data.title should be string",
      'Invalid Datasworn ruleset: data should match "then" schema',
    ],
  ],
];

describe("rulesetCheckReport", () => {
  it("summarises a clean file in one line: name and counts", () => {
    expect(
      rulesetCheckReport(readFileSync(fixturePath("clean.ruleset.json"), "utf8")),
    ).toEqual({
      ok: true,
      lines: ["OK: Trail Craft: 1 move, 4 assets, 1 oracle, 3 advancement paths"],
    });
  });

  it("checks a bare Datasworn file the same way, reading its x-mechanics", () => {
    expect(
      rulesetCheckReport(readFileSync(fixturePath("bare-clean.json"), "utf8")),
    ).toEqual({
      ok: true,
      lines: ["OK: Trail Craft: 1 move, 4 assets, 1 oracle, 3 advancement paths"],
    });
  });

  it("counts no advancement paths for a file that has none", () => {
    const file = JSON.parse(
      readFileSync(fixturePath("clean.ruleset.json"), "utf8"),
    );
    delete file.settings.advancement;

    expect(rulesetCheckReport(JSON.stringify(file)).lines).toEqual([
      "OK: Trail Craft: 1 move, 4 assets, 1 oracle, 0 advancement paths",
    ]);
  });

  it.each(problemFixtures)("reports %s's problem with its path", (file, lines) => {
    expect(
      rulesetCheckReport(readFileSync(fixturePath(file), "utf8")),
    ).toEqual({ ok: false, lines });
  });

  it("reports a file that is not JSON, and one with an unsupported wrapper", () => {
    expect(rulesetCheckReport("{nope").ok).toBe(false);
    expect(rulesetCheckReport("{nope").lines[0]).toMatch(/not valid JSON/);
    expect(
      rulesetCheckReport(JSON.stringify({ format: "iron-fellowship-ruleset", version: 9 })),
    ).toEqual({ ok: false, lines: ["Unsupported ruleset file version: 9"] });
  });

  it("reports every problem in a file with several", () => {
    const file = JSON.parse(
      readFileSync(fixturePath("clean.ruleset.json"), "utf8"),
    );
    file.settings.advancement[0].xp = -1;
    file.settings.advancement[2].from.push("asset:trail_craft/path/missing");

    expect(rulesetCheckReport(JSON.stringify(file))).toEqual({
      ok: false,
      lines: [
        "settings.advancement[0].xp: must be a whole number from 0 to 100",
        'settings.advancement[2].from[2]: unknown asset "asset:trail_craft/path/missing"',
      ],
    });
  });
});

describe("npm run ruleset:check", () => {
  const scratch = mkdtempSync(join(tmpdir(), "ruleset-check-"));
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  function run(...args: string[]) {
    const result = spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      timeout: 60000,
    });
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
    };
  }

  it("prints the one-line summary and exits 0 for a clean file", () => {
    expect(run(fixturePath("clean.ruleset.json"))).toEqual({
      status: 0,
      stdout:
        "OK: Trail Craft: 1 move, 4 assets, 1 oracle, 3 advancement paths\n",
      stderr: "",
    });
    expect(run(fixturePath("bare-clean.json")).status).toBe(0);
  });

  it.each(problemFixtures)(
    "prints %s's problem line by line and exits 1",
    (file, lines) => {
      expect(run(fixturePath(file))).toEqual({
        status: 1,
        stdout: "",
        stderr: `${lines.join("\n")}\n`,
      });
    },
  );

  it("prints every problem of a file with several, one per line", () => {
    const file = JSON.parse(
      readFileSync(fixturePath("clean.ruleset.json"), "utf8"),
    );
    file.settings.advancement[0].xp = -1;
    file.settings.advancement[1].count = 9;
    const path = join(scratch, "several.ruleset.json");
    writeFileSync(path, JSON.stringify(file));

    const result = run(path);

    expect(result.status).toBe(1);
    expect(result.stderr.trimEnd().split("\n")).toEqual([
      "settings.advancement[0].xp: must be a whole number from 0 to 100",
      "settings.advancement[1].count: must be a whole number from 1 to 2",
    ]);
  });

  it("exits 1 naming a file it cannot read, and 2 for wrong usage", () => {
    const missing = join(scratch, "nothing-here.json");
    expect(run(missing)).toMatchObject({ status: 1, stdout: "" });
    expect(run(missing).stderr).toMatch(/Cannot read .*nothing-here\.json/);

    for (const args of [[], ["a.json", "b.json"], ["--help"]]) {
      expect(run(...args), args.join(" ")).toMatchObject({
        status: 2,
        stdout: "",
        stderr: "Usage: npm run ruleset:check <file>\n",
      });
    }
  });
});
