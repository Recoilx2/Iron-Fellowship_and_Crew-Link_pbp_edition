import type { Datasworn } from "@datasworn-community/core";
import { dataswornPackageProblem, readMechanicsSettings } from "./mountedRulesets";

/**
 * The ruleset file module (#289): writes a ruleset as a file and parses
 * one back. Export writes the wrapper decided in #275 --
 * `{ format, version, name, settings, datasworn }` -- around the
 * Datasworn package. Import also accepts a bare Datasworn ruleset
 * package (a config file): its `title` becomes the name and its
 * `x-mechanics` the settings. Settings are the settings registry's raw
 * stored values (#286): only values that differ from the defaults are
 * stored, and `settingFor` normalizes them on read.
 *
 * A parse refusal throws an Error naming the first problem -- not JSON,
 * over 25 MB, or the Datasworn check's first problem -- and the caller
 * saves nothing from a file that did not parse.
 */
export const RULESET_FILE_FORMAT = "iron-fellowship-ruleset";
export const RULESET_FILE_VERSION = 1;
export const RULESET_FILE_MAX_BYTES = 25 * 1024 * 1024;
export const RULESET_FILE_TOO_LARGE_MESSAGE =
  "Ruleset file is over 25 MB; choose a smaller file.";

/** What a ruleset file carries: its name, Datasworn content and raw settings. */
export interface RulesetFileContents {
  name: string;
  package: Datasworn.Ruleset;
  settings: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The download name for a ruleset's file, from its name. */
export function rulesetFileName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${slug || "ruleset"}.ruleset.json`;
}

/** Writes a ruleset as the #275 wrapper file's text. */
export function writeRulesetFile(ruleset: RulesetFileContents): string {
  return JSON.stringify({
    format: RULESET_FILE_FORMAT,
    version: RULESET_FILE_VERSION,
    name: ruleset.name,
    settings: ruleset.settings,
    datasworn: ruleset.package,
  });
}

function checkedPackage(data: unknown): Datasworn.Ruleset {
  const problem = dataswornPackageProblem(data, { type: "ruleset" });
  if (problem) {
    throw new Error(`Invalid Datasworn ruleset: ${problem}`);
  }
  return data as Datasworn.Ruleset;
}

/**
 * Parses a ruleset file's text (a #275 wrapper or a bare Datasworn
 * package). Throws naming the first problem: the size guard runs before
 * the JSON read, and the Datasworn check before anything is returned.
 */
export function parseRulesetFile(text: string): RulesetFileContents {
  if (new TextEncoder().encode(text).length > RULESET_FILE_MAX_BYTES) {
    throw new Error(RULESET_FILE_TOO_LARGE_MESSAGE);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new Error(
      `Ruleset file is not valid JSON: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  if (!isRecord(parsed)) {
    throw new Error("Ruleset file is not a JSON object.");
  }

  if ("format" in parsed) {
    if (parsed.format !== RULESET_FILE_FORMAT) {
      throw new Error(
        `Unsupported ruleset file format: ${String(parsed.format)}`,
      );
    }
    if (parsed.version !== RULESET_FILE_VERSION) {
      throw new Error(
        `Unsupported ruleset file version: ${String(parsed.version)}`,
      );
    }
    if (typeof parsed.name !== "string" || parsed.name.trim().length === 0) {
      throw new Error("Ruleset file has no name.");
    }
    if (parsed.settings !== undefined && !isRecord(parsed.settings)) {
      throw new Error("Ruleset file settings must be an object.");
    }
    if (parsed.datasworn === undefined) {
      throw new Error("Ruleset file has no Datasworn package.");
    }
    return {
      name: parsed.name,
      package: checkedPackage(parsed.datasworn),
      settings: parsed.settings ? { ...parsed.settings } : {},
    };
  }

  const packageData = checkedPackage(parsed);
  if (typeof parsed.title !== "string" || parsed.title.trim().length === 0) {
    throw new Error("Ruleset file has no name.");
  }
  return {
    name: parsed.title,
    package: packageData,
    settings: readMechanicsSettings(parsed),
  };
}
