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

/**
 * Specs that read a list every spec's rows can land in and expect it
 * empty: the Adventures list also shows the adventures other GMs have
 * shared (#828), so its "first adventure" empty state holds only while
 * no other spec has one up (and some specs leave a shared adventure
 * orphaned when their person goes). They run alone, before the rest.
 */
export const NEEDS_QUIET_STACK_MARKER =
  /Your first adventure will hold the people/;

export function needsQuietStack(source: string): boolean {
  return NEEDS_QUIET_STACK_MARKER.test(source);
}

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

/**
 * What loads the model list from the model server: the builder pages (by
 * address, or through the "Open builder" link) and the GM assistant
 * panel (its Assistant button). A spec that does one of these must hold
 * the shared stand-in, or its call may land on another spec's script.
 */
export const OPENS_MODEL_PAGE_MARKERS: RegExp[] = [
  /(signInAs|goto)\([^;]*\/builder/,
  /name: "Assistant", exact: true/,
  /name: [^}]*Open builder[^}]*\}\)[\s\S]{0,60}\.click\(/,
];

export function opensModelPage(source: string): boolean {
  return OPENS_MODEL_PAGE_MARKERS.some((marker) => marker.test(source));
}
