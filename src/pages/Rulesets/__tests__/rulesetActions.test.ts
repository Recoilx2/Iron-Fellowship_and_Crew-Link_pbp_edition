/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RulesetCatalogueEntry } from "data/rulesetCatalogue";
import { rememberReference } from "functions/errorReference";

// Seam under test: the ruleset copy step and the ruleset file reader both
// ruleset pages share, with only the API calls and the catalogue mocked.
// The file reader keeps the real parser, so its messages are the pages'
// own.

const loadRuleset = vi.hoisted(() => vi.fn());
const copyRuleset = vi.hoisted(() => vi.fn());
vi.mock("data/rulesetCatalogue", () => ({ load: loadRuleset }));
vi.mock("api-calls/rulesets/copyRuleset", () => ({ copyRuleset }));

import {
  copyRulesetUnderName,
  readRulesetFile,
  rulesetCopyFailure,
} from "../rulesetActions";

const ENTRY_WITH_ROW: RulesetCatalogueEntry = {
  id: "classic",
  name: "Ironsworn",
  source: "built-in",
  hasRow: true,
  creator: null,
};
const ENTRY_WITHOUT_ROW: RulesetCatalogueEntry = {
  ...ENTRY_WITH_ROW,
  id: "mounted-1",
  source: "mounted",
  hasRow: false,
};

function validDataswornPackage() {
  return {
    _id: "hearth",
    type: "ruleset",
    datasworn_version: "0.3.0",
    title: "Hearth rules",
    url: "https://example.com/hearth",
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
  };
}

function goodRulesetFile(): File {
  return new File(
    [
      JSON.stringify({
        format: "iron-fellowship-ruleset",
        version: 1,
        name: "Hearth rules, revised",
        settings: { actionTotalCap: 11 },
        datasworn: validDataswornPackage(),
      }),
    ],
    "hearth.ruleset.json",
    { type: "application/json" }
  );
}

describe("copyRulesetUnderName", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    loadRuleset.mockResolvedValue({
      id: "classic",
      name: "Ironsworn",
      package: { _id: "classic" },
      settings: { useMomentumOnBurn: true },
    });
    copyRuleset.mockResolvedValue("copy-9");
  });

  it("throws for a missing user without loading or copying", async () => {
    await expect(
      copyRulesetUnderName({ uid: null, entry: ENTRY_WITH_ROW, name: "Mine" })
    ).rejects.toThrow("Copying a ruleset needs a signed-in user.");
    await expect(
      copyRulesetUnderName({
        uid: undefined,
        entry: ENTRY_WITH_ROW,
        name: "Mine",
      })
    ).rejects.toThrow("Copying a ruleset needs a signed-in user.");

    expect(loadRuleset).not.toHaveBeenCalled();
    expect(copyRuleset).not.toHaveBeenCalled();
  });

  it("copies with copiedFrom naming the source row, and resolves to the new id", async () => {
    const copyId = await copyRulesetUnderName({
      uid: "me",
      entry: ENTRY_WITH_ROW,
      name: "Mine",
    });

    expect(copyId).toBe("copy-9");
    expect(loadRuleset).toHaveBeenCalledExactlyOnceWith("classic");
    expect(copyRuleset).toHaveBeenCalledExactlyOnceWith({
      creator: "me",
      sourceName: "Ironsworn",
      package: { _id: "classic" },
      settings: { useMomentumOnBurn: true },
      copiedFrom: "classic",
      name: "Mine",
    });
  });

  it("copies with copiedFrom null when the source has no row", async () => {
    await copyRulesetUnderName({
      uid: "me",
      entry: ENTRY_WITHOUT_ROW,
      name: "Mine",
    });

    expect(copyRuleset).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ copiedFrom: null })
    );
  });
});

describe("rulesetCopyFailure", () => {
  it("says Failed to copy ruleset with the error's reference", () => {
    const error = new Error("rulesets_pkey leaked");
    rememberReference(error, "ABC123");

    expect(rulesetCopyFailure("copy", error)).toBe(
      "Failed to copy ruleset. (ref: ABC123)"
    );
  });

  it("says Failed to create ruleset with the error's reference", () => {
    const error = new Error("rulesets_pkey leaked");
    rememberReference(error, "XYZ789");

    expect(rulesetCopyFailure("create", error)).toBe(
      "Failed to create ruleset. (ref: XYZ789)"
    );
  });
});

describe("readRulesetFile", () => {
  it("returns the parsed contents for a good file", async () => {
    await expect(readRulesetFile(goodRulesetFile(), "me")).resolves.toEqual({
      contents: {
        name: "Hearth rules, revised",
        package: validDataswornPackage(),
        settings: { actionTotalCap: 11 },
      },
    });
  });

  it("refuses a too-large file before anything else, even signed out", async () => {
    const big = goodRulesetFile();
    Object.defineProperty(big, "size", { value: 30 * 1024 * 1024 });

    await expect(readRulesetFile(big, null)).resolves.toEqual({
      error: "Ruleset file is over 25 MB; choose a smaller file.",
    });
  });

  it("returns the parser's message for a file that does not parse, even signed out", async () => {
    const broken = new File(["{not json"], "broken.json", {
      type: "application/json",
    });

    const result = await readRulesetFile(broken, null);
    expect(result).toEqual({
      error: expect.stringContaining("not valid JSON"),
    });
  });

  it("returns the unreadable message when the file cannot be read at all", async () => {
    const unreadable = goodRulesetFile();
    vi.spyOn(unreadable, "text").mockRejectedValue("disk went away");

    await expect(readRulesetFile(unreadable, "me")).resolves.toEqual({
      error: "Ruleset file could not be read.",
    });
  });

  it("asks a signed-out user to sign in, after the file itself checks out", async () => {
    await expect(readRulesetFile(goodRulesetFile(), null)).resolves.toEqual({
      error: "Sign in to import a ruleset.",
    });
  });
});
