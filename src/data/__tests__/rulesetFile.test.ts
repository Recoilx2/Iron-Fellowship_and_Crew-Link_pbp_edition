import type { Datasworn } from "@datasworn-community/core";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { settingFor } from "config/rulesetSettings";
import {
  checkRulesetFile,
  parseRulesetFile,
  rulesetFileName,
  writeRulesetFile,
} from "../rulesetFile";

// Seam under test: the ruleset file module's write and parse (#289). A
// written file is the #275 wrapper around the Datasworn package; parsing
// also accepts a bare Datasworn package (a config file), whose title is
// the name and whose `x-mechanics` are the settings. Refusals name the
// first problem and save nothing (the page only saves what parses).

function validPackage(
  overrides: Record<string, unknown> = {},
): Datasworn.Ruleset {
  return {
    _id: "frontier_e2e",
    type: "ruleset",
    datasworn_version: "0.3.0",
    title: "Frontier E2E",
    url: "https://example.com/frontier-e2e",
    license: "https://creativecommons.org/licenses/by/4.0",
    date: "2026-11-27",
    authors: [{ name: "Stack Template" }],
    rules: {
      stats: {},
      condition_meters: {},
      special_tracks: {},
      impacts: {},
      tags: {},
    },
    oracles: {},
    moves: {},
    assets: {},
    ...overrides,
  } as unknown as Datasworn.Ruleset;
}

describe("ruleset file", () => {
  it("names the download from the ruleset's name", () => {
    expect(rulesetFileName("My Cool Ruleset!")).toBe("my-cool-ruleset.ruleset.json");
    expect(rulesetFileName("Café")).toBe("cafe.ruleset.json");
    expect(rulesetFileName("!!!")).toBe("ruleset.ruleset.json");
  });

  it("writes the wrapper shape decided in #275", () => {
    const text = writeRulesetFile({
      name: "My Ruleset",
      package: validPackage(),
      settings: { actionTotalCap: 12, progressTracks: ["Oath", "Trail"] },
    });

    expect(JSON.parse(text)).toEqual({
      format: "iron-fellowship-ruleset",
      version: 1,
      name: "My Ruleset",
      settings: { actionTotalCap: 12, progressTracks: ["Oath", "Trail"] },
      datasworn: validPackage(),
    });
  });

  it("returns the same name, content and settings when a written file is parsed", () => {
    const ruleset = {
      name: "My Ruleset",
      package: validPackage(),
      settings: { actionTotalCap: 12, progressTracks: ["Oath", "Trail"] },
    };

    expect(parseRulesetFile(writeRulesetFile(ruleset))).toEqual(ruleset);
  });

  it("accepts a wrapper file written by hand", () => {
    const text = JSON.stringify({
      format: "iron-fellowship-ruleset",
      version: 1,
      name: "Hand Written",
      settings: { actionTotalCap: 9 },
      datasworn: validPackage(),
    });

    expect(parseRulesetFile(text)).toEqual({
      name: "Hand Written",
      package: validPackage(),
      settings: { actionTotalCap: 9 },
    });
  });

  it("accepts a bare Datasworn package, taking its title as the name and its x-mechanics as settings", () => {
    const bare = validPackage({
      "x-mechanics": {
        progressTracks: ["Oath", "Trail", "Peril"],
        actionTotalCap: 12,
      },
    });

    expect(parseRulesetFile(JSON.stringify(bare))).toEqual({
      name: "Frontier E2E",
      package: bare,
      settings: {
        progressTracks: ["Oath", "Trail", "Peril"],
        actionTotalCap: 12,
      },
    });
  });

  it("refuses a file that is not JSON", () => {
    expect(() => parseRulesetFile("{not json")).toThrow(/not valid JSON/);
  });

  it("refuses a file over 25 MB", () => {
    const text = " ".repeat(25 * 1024 * 1024 + 1);

    expect(() => parseRulesetFile(text)).toThrow(/over 25 MB/);
  });

  it("refuses invalid Datasworn, naming the first problem", () => {
    const text = JSON.stringify({
      format: "iron-fellowship-ruleset",
      version: 1,
      name: "Broken",
      settings: {},
      datasworn: validPackage({ title: 42 }),
    });

    expect(() => parseRulesetFile(text)).toThrow(/Invalid Datasworn/);
    expect(() => parseRulesetFile(text)).toThrow(/title/);
  });

  it("refuses a bare expansion package, which is not a ruleset", () => {
    const expansion = validPackage({ type: "expansion", ruleset: "classic" });

    expect(() => parseRulesetFile(JSON.stringify(expansion))).toThrow(/type/);
  });

  it("refuses a wrapper from a newer file version", () => {
    const text = JSON.stringify({
      format: "iron-fellowship-ruleset",
      version: 2,
      name: "Future",
      settings: {},
      datasworn: validPackage(),
    });

    expect(() => parseRulesetFile(text)).toThrow(/version/);
  });
});

// Advancement paths (#1389, task 4) sit in the mechanics settings: the
// wrapper's `settings`, or a bare package's `x-mechanics`. The fixtures
// are small invented rulesets (src/data/__tests__/fixtures/rulesetCheck).

function fixtureText(name: string): string {
  return readFileSync(
    new URL(`./fixtures/rulesetCheck/${name}`, import.meta.url),
    "utf8",
  );
}

function fixtureJson(name: string): Record<string, unknown> {
  return JSON.parse(fixtureText(name)) as Record<string, unknown>;
}

const fixtureAdvancement = (
  fixtureJson("clean.ruleset.json").settings as Record<string, unknown>
).advancement;

describe("ruleset file advancement (#1389)", () => {
  it("imports a file whose advancement paths are sound, keeping them as written", () => {
    const { settings } = parseRulesetFile(fixtureText("clean.ruleset.json"));

    expect(settings.advancement).toEqual(fixtureAdvancement);
    expect(settingFor({ settings }, "advancement")).toEqual(fixtureAdvancement);
  });

  it("exports the same advancement it imported, with no loss and the same order", () => {
    const imported = parseRulesetFile(fixtureText("clean.ruleset.json"));

    const exported = writeRulesetFile(imported);

    expect(JSON.parse(exported).settings).toEqual({
      actionTotalCap: 12,
      advancement: fixtureAdvancement,
    });
    const again = parseRulesetFile(exported);
    expect(again).toEqual(imported);
    expect(again.settings.advancement).toEqual(fixtureAdvancement);
    // A second trip changes nothing, byte for byte.
    expect(writeRulesetFile(again)).toBe(exported);
  });

  it("round-trips a path's optional count: present stays, absent stays absent", () => {
    const again = parseRulesetFile(
      writeRulesetFile(parseRulesetFile(fixtureText("clean.ruleset.json"))),
    );
    const paths = again.settings.advancement as Record<string, unknown>[];

    expect(paths.map((path) => "count" in path)).toEqual([false, true, false]);
    expect(paths[1].count).toBe(2);
  });

  it("takes a bare package's x-mechanics advancement into the exported wrapper's settings", () => {
    const bare = parseRulesetFile(fixtureText("bare-clean.json"));

    expect(bare.settings.advancement).toEqual(fixtureAdvancement);
    const exported = JSON.parse(writeRulesetFile(bare));
    expect(exported.settings.advancement).toEqual(fixtureAdvancement);
    expect(parseRulesetFile(JSON.stringify(exported)).settings.advancement).toEqual(
      fixtureAdvancement,
    );
  });

  it("imports a file with no advancement, or an empty list, exactly as before", () => {
    const plain = JSON.stringify({
      format: "iron-fellowship-ruleset",
      version: 1,
      name: "Plain",
      settings: { actionTotalCap: 9 },
      datasworn: validPackage(),
    });
    expect(parseRulesetFile(plain).settings).toEqual({ actionTotalCap: 9 });
    expect(settingFor({ settings: { actionTotalCap: 9 } }, "advancement")).toEqual(
      [],
    );

    const empty = JSON.stringify({
      ...JSON.parse(plain),
      settings: { advancement: [] },
    });
    expect(parseRulesetFile(empty).settings).toEqual({ advancement: [] });
  });

  it.each([
    [
      "unknown-asset.ruleset.json",
      'settings.advancement[1].from[1]: unknown asset "asset:trail_craft/path/missing"',
    ],
    [
      "self-from.ruleset.json",
      "settings.advancement[0].from[0]: an asset cannot advance from itself",
    ],
    [
      "duplicate-asset.ruleset.json",
      'settings.advancement[1].asset: "asset:trail_craft/path/ranger" is already advanced into by settings.advancement[0]',
    ],
    [
      "count-too-high.ruleset.json",
      "settings.advancement[0].count: must be a whole number from 1 to 1",
    ],
    [
      "xp-out-of-range.ruleset.json",
      "settings.advancement[0].xp: must be a whole number from 0 to 100",
    ],
    [
      "unknown-key.ruleset.json",
      "settings.advancement[0].cost: unknown key (an entry has asset, from, count and xp)",
    ],
  ])("refuses %s at import, naming the problem and its path", (file, problem) => {
    expect(() => parseRulesetFile(fixtureText(file))).toThrow(
      new Error(problem),
    );
    expect(checkRulesetFile(fixtureText(file))).toEqual({ problems: [problem] });
  });

  it("refuses a loop no one can enter, at import naming its first entry, and lists both entries", () => {
    const text = fixtureText("cycle.ruleset.json");
    const stuck = (asset: string, index: number, other: string) =>
      `settings.advancement[${index}]: "asset:trail_craft/path/${asset}" can never be unlocked: it needs 1 of its from assets, but only 0 can ever be unlocked (these never can: "asset:trail_craft/path/${other}")`;

    expect(checkRulesetFile(text).problems).toEqual([
      stuck("ranger", 0, "scout"),
      stuck("scout", 1, "ranger"),
    ]);
    expect(() => parseRulesetFile(text)).toThrow(
      new Error(stuck("ranger", 0, "scout")),
    );
  });

  it("imports a loop that has another way in, and keeps it on export", () => {
    const text = fixtureText("or-loop.ruleset.json");

    expect(checkRulesetFile(text).problems).toEqual([]);
    const imported = parseRulesetFile(text);
    expect(parseRulesetFile(writeRulesetFile(imported)).settings).toEqual(
      imported.settings,
    );
  });

  it("names x-mechanics in a bare package's advancement problems", () => {
    const bare = fixtureJson("bare-clean.json");
    (bare["x-mechanics"] as { advancement: unknown[] }).advancement.push({
      asset: "asset:trail_craft/path/gone",
      from: ["asset:trail_craft/path/scout"],
      xp: 1,
    });

    expect(checkRulesetFile(JSON.stringify(bare)).problems).toEqual([
      'x-mechanics.advancement[3].asset: unknown asset "asset:trail_craft/path/gone"',
    ]);
  });

  it("reads a stored advancement of null as none, and refuses any other value that is not a list", () => {
    const withNull = fixtureJson("clean.ruleset.json");
    withNull.settings = { advancement: null };
    expect(parseRulesetFile(JSON.stringify(withNull)).settings).toEqual({
      advancement: null,
    });

    for (const advancement of ["ranger", 0, false, { asset: "a" }]) {
      const file = fixtureJson("clean.ruleset.json");
      file.settings = { advancement };
      expect(checkRulesetFile(JSON.stringify(file)).problems).toEqual([
        "settings.advancement: must be a list of advancement paths",
      ]);
    }
  });

  it("checks against the package's assets however deep their collections nest", () => {
    const file = fixtureJson("clean.ruleset.json");
    const datasworn = file.datasworn as {
      assets: Record<string, Record<string, unknown>>;
    };
    const path = datasworn.assets.path;
    datasworn.assets.path = {
      ...path,
      contents: {},
      collections: {
        inner: { ...path, contents: path.contents, collections: {} },
      },
    };

    expect(checkRulesetFile(JSON.stringify(file)).problems).toEqual([]);
  });

  it("lists every problem with a file, Datasworn problems first, and returns no contents", () => {
    const file = fixtureJson("clean.ruleset.json");
    (file.datasworn as Record<string, unknown>).title = 7;
    file.settings = {
      advancement: [
        { asset: "asset:trail_craft/path/ranger", from: [], xp: 200 },
        { asset: "asset:trail_craft/path/ranger", from: ["asset:nowhere"], xp: 1 },
      ],
    };

    const result = checkRulesetFile(JSON.stringify(file));

    expect(result.contents).toBeUndefined();
    expect(result.problems).toEqual([
      "Invalid Datasworn ruleset: data.title should be string",
      'Invalid Datasworn ruleset: data should match "then" schema',
      "settings.advancement[0].from: must list 1 to 50 assets, found 0",
      "settings.advancement[0].xp: must be a whole number from 0 to 100",
      'settings.advancement[1].from[0]: unknown asset "asset:nowhere"',
      'settings.advancement[1].asset: "asset:trail_craft/path/ranger" is already advanced into by settings.advancement[0]',
    ]);
  });
});
