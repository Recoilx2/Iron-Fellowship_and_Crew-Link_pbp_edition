import type { Datasworn } from "@datasworn-community/core";
import { describe, expect, it } from "vitest";
import {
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
