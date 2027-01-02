import type { Datasworn } from "@datasworn-community/core";
import { isRecord } from "functions/isRecord";
import { slugifyExportName } from "services/export/exportFilename";
import {
  ADVANCEMENT_SETTING,
  BARE_SETTINGS_PATH,
  WRAPPER_SETTINGS_PATH,
  advancementProblems,
  assetIdsOf,
} from "../../supabase/functions/shared/advancement";
import { dataswornPackageProblems, readMechanicsSettings } from "./mountedRulesets";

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
 * over 25 MB, the Datasworn check's first problem, or a problem with the
 * advancement setting (#1389) -- and the caller saves nothing from a file
 * that did not parse.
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

/** The download name for a ruleset's file, from its name. */
export function rulesetFileName(name: string): string {
  return `${slugifyExportName(name, "ruleset")}.ruleset.json`;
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

const DATASWORN_PROBLEM = "Invalid Datasworn ruleset: ";

/** What checking a ruleset file's text found: its contents when it is clean, else every problem. */
export type RulesetFileCheck =
  | { contents: RulesetFileContents; problems: [] }
  | { contents?: undefined; problems: string[] };

function refused(message: string): RulesetFileCheck {
  return { problems: [message] };
}

/**
 * Checks a ruleset file's text (a #275 wrapper or a bare Datasworn
 * package) and lists every problem, one line each, in the order found:
 * the size guard and the wrapper's own checks stop at their one problem;
 * after that come every Datasworn schema problem, the name, and every
 * problem with the advancement setting (#1389), each naming its path
 * (`settings.advancement[3].from[1]`, or under `x-mechanics` in a bare
 * package). The contents come back only when there is no problem.
 * `parseRulesetFile` (import) and `npm run ruleset:check` both read the
 * file through this one check.
 */
export function checkRulesetFile(text: string): RulesetFileCheck {
  if (new TextEncoder().encode(text).length > RULESET_FILE_MAX_BYTES) {
    return refused(RULESET_FILE_TOO_LARGE_MESSAGE);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    return refused(
      `Ruleset file is not valid JSON: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  if (!isRecord(parsed)) {
    return refused("Ruleset file is not a JSON object.");
  }

  let name: unknown;
  let datasworn: unknown;
  let settings: Record<string, unknown>;
  let settingsPath: string;
  if ("format" in parsed) {
    if (parsed.format !== RULESET_FILE_FORMAT) {
      return refused(
        `Unsupported ruleset file format: ${String(parsed.format)}`,
      );
    }
    if (parsed.version !== RULESET_FILE_VERSION) {
      return refused(
        `Unsupported ruleset file version: ${String(parsed.version)}`,
      );
    }
    if (typeof parsed.name !== "string" || parsed.name.trim().length === 0) {
      return refused("Ruleset file has no name.");
    }
    if (parsed.settings !== undefined && !isRecord(parsed.settings)) {
      return refused("Ruleset file settings must be an object.");
    }
    if (parsed.datasworn === undefined) {
      return refused("Ruleset file has no Datasworn package.");
    }
    name = parsed.name;
    datasworn = parsed.datasworn;
    settings = parsed.settings ? { ...parsed.settings } : {};
    settingsPath = WRAPPER_SETTINGS_PATH;
  } else {
    name = parsed.title;
    datasworn = parsed;
    settings = readMechanicsSettings(parsed);
    settingsPath = BARE_SETTINGS_PATH;
  }

  const problems = dataswornPackageProblems(datasworn, {
    type: "ruleset",
  }).map((problem) => `${DATASWORN_PROBLEM}${problem}`);
  if (typeof name !== "string" || name.trim().length === 0) {
    problems.push("Ruleset file has no name.");
  }
  if (settings[ADVANCEMENT_SETTING] !== undefined) {
    problems.push(
      ...advancementProblems(
        settings[ADVANCEMENT_SETTING],
        assetIdsOf(datasworn),
        settingsPath,
      ),
    );
  }
  if (problems.length > 0) {
    return { problems };
  }
  return {
    contents: {
      name: name as string,
      package: datasworn as Datasworn.Ruleset,
      settings,
    },
    problems: [],
  };
}

/**
 * Parses a ruleset file's text (a #275 wrapper or a bare Datasworn
 * package). Throws naming the first problem `checkRulesetFile` finds, so
 * the caller saves nothing from a file that did not parse.
 */
export function parseRulesetFile(text: string): RulesetFileContents {
  const { contents, problems } = checkRulesetFile(text);
  if (!contents) {
    throw new Error(problems[0]);
  }
  return contents;
}
