import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Which browser-test files use what the whole stack copy shares
 * (ticket #1380), found by what each file imports or does. Read by
 * `playwright.config.ts` (to put the files in the right project) and by
 * `deletePerson` (to know when a person's rulesets need to settle); a
 * new spec lands in the right group without anyone editing a list.
 */

/** Specs that script the shared stand-in model (`e2e/standIn.ts`). */
export const STAND_IN_MARKER =
  /from "\.\/(standIn|fakeAssistantSpec|setupSuite)"/;

/** Specs that create or delete rulesets, or copy one through the app. */
export const RULESET_MARKERS: RegExp[] = [
  /from\("rulesets"\)[\s\S]{0,80}?\.(insert|delete|upsert)\(/,
  /from "\.\/(ruleset(Copy|Assets)Helper|setupSuite|fakeAssistantSpec)"/,
  /Copy of |New ruleset|Import ruleset|rpc\("[a-z_]*ruleset[a-z_]*"/,
];

export function usesStandIn(source: string): boolean {
  return STAND_IN_MARKER.test(source);
}

export function createsRulesets(source: string): boolean {
  return RULESET_MARKERS.some((marker) => marker.test(source));
}

/** True when the spec file at `path` creates or deletes rulesets. */
export function specFileCreatesRulesets(path: string): boolean {
  // The shared setup-pass suite declares its tests itself, so that is the
  // file a running test reports; it copies a ruleset.
  if (path.endsWith("setupSuite.ts")) return true;
  try {
    return createsRulesets(readFileSync(path, "utf8"));
  } catch {
    return false;
  }
}

/** The `*.spec.ts` files in `dir`, each with its source. */
export function readSpecSources(
  dir: string
): Array<{ file: string; source: string }> {
  return readdirSync(dir)
    .filter((file) => file.endsWith(".spec.ts"))
    .map((file) => ({ file, source: readFileSync(join(dir, file), "utf8") }));
}
