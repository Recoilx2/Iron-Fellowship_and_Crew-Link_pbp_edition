import {
  DATASWORN_SCHEMA_VERSION,
  Datasworn,
} from "@datasworn-community/core";
import Ajv from "ajv";
import dataswornSchema from "@datasworn-community/core/json/datasworn.schema.json";
import { logError } from "functions/errorReference";
import { isRecord } from "functions/isRecord";

/** Where nginx serves a copy's read-only ruleset volume. */
export const MOUNTED_RULESETS_PATH = "/config/rulesets";
export const MOUNTED_MANIFEST_PATH = `${MOUNTED_RULESETS_PATH}/manifest.json`;

export interface MountedPackageRef {
  id: string;
  path: string;
  name: string;
  type: "ruleset" | "expansion";
  isHomebrew?: boolean;
  note?: string;
  licenseInfo?: {
    license: string;
    licenseUrl: string;
    url?: string;
    author: string;
  };
}

export interface MountedManifest {
  version: 1;
  ruleset?: MountedPackageRef;
  expansions: MountedPackageRef[];
}

export interface MountedPackage {
  ref: MountedPackageRef;
  data: Datasworn.Ruleset | Datasworn.Expansion;
}

export interface MountedRulesets {
  manifest: MountedManifest;
  packages: MountedPackage[];
}

/**
 * Optional extension fields on a mounted Datasworn ruleset. Datasworn
 * allows additional properties, so a package can carry its own mechanics
 * overrides without a second config file. The retired branding block is
 * ignored with a log line when a package still carries one (#298).
 */
export const MECHANICS_KEY = "x-mechanics";

const EMPTY_MANIFEST: MountedManifest = { version: 1, expansions: [] };

// The Datasworn schema is draft-07. It is already a dependency of the site,
// so validate against the published artifact rather than re-describing it.
// `markdown` is a custom format for prose: the schema's string type is all
// that can be checked here.
const ajv = new Ajv({ allErrors: true, logger: false });
ajv.addFormat("markdown", () => true);
const isValidDataswornPackage = ajv.compile(dataswornSchema);

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/**
 * Only root-relative paths inside the mounted rulesets directory are allowed.
 * A synthetic base is enough to catch absolute URLs, encoded traversal and
 * other paths that would escape the mount: every accepted path must survive
 * URL parsing unchanged and stay under the prefix.
 */
function mountedPackageUrl(path: unknown): URL {
  assert(typeof path === "string", "package path must be a string");
  assert(
    path.startsWith(`${MOUNTED_RULESETS_PATH}/`),
    `package path must start with ${MOUNTED_RULESETS_PATH}/`,
  );
  assert(
    !/\\|\.\.|%|[?#]/.test(path),
    `package path must not contain traversal or URL syntax: ${path}`,
  );

  const base = "http://site.invalid";
  const url = new URL(path, base);
  assert(
    url.origin === base &&
      url.pathname === path &&
      url.pathname.startsWith(`${MOUNTED_RULESETS_PATH}/`),
    `package path is not same-origin and inside the mount: ${path}`,
  );
  return url;
}

const PACKAGE_ID = /^[a-z][a-z0-9_]*$/;

function parseRef(value: unknown, label: string): MountedPackageRef {
  assert(isRecord(value), `${label} must be an object`);
  const { id, path, name, type } = value;
  assert(
    typeof id === "string" && PACKAGE_ID.test(id),
    `${label} has an invalid id`,
  );
  assert(typeof path === "string" && path.length > 0, `${label} has no path`);
  assert(typeof name === "string" && name.length > 0, `${label} has no name`);
  assert(
    type === "ruleset" || type === "expansion",
    `${label} has an invalid type`,
  );

  const ref: MountedPackageRef = { id, path, name, type };
  if (value.replacesBase !== undefined) {
    // Retired in #291: a config-file ruleset joins the catalogue instead
    // of replacing the base, so the old key is ignored, not honoured (#298).
    logSkipped(new Error(`${label}: replacesBase ignored`));
  }
  if (value.isHomebrew !== undefined) {
    assert(
      typeof value.isHomebrew === "boolean",
      `${label} has an invalid isHomebrew`,
    );
    ref.isHomebrew = value.isHomebrew;
  }
  if (value.note !== undefined) {
    assert(typeof value.note === "string", `${label} has an invalid note`);
    ref.note = value.note;
  }
  if (value.licenseInfo !== undefined) {
    assert(
      isRecord(value.licenseInfo) &&
        typeof value.licenseInfo.license === "string" &&
        typeof value.licenseInfo.licenseUrl === "string" &&
        typeof value.licenseInfo.author === "string" &&
        (value.licenseInfo.url === undefined ||
          typeof value.licenseInfo.url === "string"),
      `${label} has invalid licenseInfo`,
    );
    ref.licenseInfo = {
      license: value.licenseInfo.license,
      licenseUrl: value.licenseInfo.licenseUrl,
      author: value.licenseInfo.author,
      ...(value.licenseInfo.url === undefined
        ? {}
        : { url: value.licenseInfo.url }),
    };
  }
  return ref;
}

/**
 * The manifest's ruleset ref as listing it needs it (id and name only; the
 * package loads in `loadMountedManifest`). Listing must not load packages,
 * so this cannot reuse `parseRef`, which also demands a path; it shares
 * the id rule and the retired-key handling instead. Anything else answers
 * undefined, as a manifest with no usable ruleset ref.
 */
export function parseMountedRulesetListRef(
  value: unknown,
): { id: string; name: string } | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  const { id, name, type } = value;
  if (
    typeof id !== "string" ||
    !PACKAGE_ID.test(id) ||
    typeof name !== "string" ||
    name.length === 0 ||
    type !== "ruleset"
  ) {
    return undefined;
  }
  if (value.replacesBase !== undefined) {
    // Retired in #291, as in `parseRef`: logged, not honoured (#298).
    logSkipped(new Error(`${id}: replacesBase ignored`));
  }
  return { id, name };
}

function parseManifest(value: unknown): MountedManifest {
  assert(isRecord(value), "manifest must be an object");
  assert(value.version === 1, "manifest version must be 1");
  assert(Array.isArray(value.expansions), "manifest expansions must be an array");

  const ruleset =
    value.ruleset === undefined
      ? undefined
      : parseRef(value.ruleset, "manifest ruleset");
  const expansions = value.expansions.map((entry, index) =>
    parseRef(entry, `manifest expansions[${index}]`),
  );
  return {
    version: 1,
    ...(ruleset ? { ruleset } : {}),
    expansions,
  };
}

/**
 * The first problem with a Datasworn package (#289): "" when the package
 * passes the schema at the shipped Datasworn version and matches the
 * expected id and type, when those are given. Import reuses this one
 * validator so its refusal names the first problem. The mounted path
 * below asks for all schema problems instead, as it always has, so a
 * config-file author debugging a bad package sees every problem in the
 * skip log. An expansion's own Datasworn `ruleset` field says which
 * ruleset it belongs to; the schema has already required and shaped
 * that field, and registration files the expansion under it (#291, #298).
 */
export function dataswornPackageProblem(
  data: unknown,
  expected: { id?: string; type?: string } = {},
): string {
  return packageProblems(data, expected, false)[0] ?? "";
}

/**
 * Every problem with a Datasworn package, one line each: each schema
 * error on its own, or the one later check that failed. Empty when the
 * package is fine. The ruleset check tool prints these (#1389).
 */
export function dataswornPackageProblems(
  data: unknown,
  expected: { id?: string; type?: string } = {},
): string[] {
  return packageProblems(data, expected, true);
}

function packageProblems(
  data: unknown,
  expected: { id?: string; type?: string },
  allSchemaProblems: boolean,
): string[] {
  if (!isRecord(data)) {
    return ["package is not an object"];
  }
  if (!isValidDataswornPackage(data)) {
    const errors = isValidDataswornPackage.errors ?? [];
    if (errors.length === 0) {
      return ["package fails the Datasworn schema"];
    }
    return (allSchemaProblems ? errors : errors.slice(0, 1)).map((error) =>
      ajv.errorsText([error], { separator: "; " }),
    );
  }
  if (data.datasworn_version !== DATASWORN_SCHEMA_VERSION) {
    return [
      `datasworn_version is ${String(
        data.datasworn_version,
      )}, expected ${DATASWORN_SCHEMA_VERSION}`,
    ];
  }
  if (expected.id !== undefined && data._id !== expected.id) {
    return [`package _id is ${String(data._id)}`];
  }
  if (expected.type !== undefined && data.type !== expected.type) {
    return [`package type is ${String(data.type)}, expected ${expected.type}`];
  }
  return [];
}

function packageValidationError(
  data: unknown,
  ref: MountedPackageRef,
): string {
  const problems = packageProblems(
    data,
    {
      id: ref.id,
      type: ref.type,
    },
    true,
  );
  return problems.length > 0
    ? `${ref.id}: ${problems.join("; ")}`
    : "";
}

/**
 * A package's `x-mechanics` settings (#289): the raw values a config
 * file carries, or none when it carries no object there. The catalogue
 * loader and ruleset-file import read settings through this one parse.
 */
export function readMechanicsSettings(
  data: unknown,
): Record<string, unknown> {
  if (!isRecord(data)) {
    return {};
  }
  const settings = data[MECHANICS_KEY];
  return isRecord(settings) ? { ...settings } : {};
}

function logSkipped(error: unknown): void {
  logError("mountedRulesets", error);
}

/**
 * Reads the manifest and its Datasworn packages from the same-origin mount.
 * A copy with no volume simply has no manifest (404), which is not an error.
 * Anything malformed is logged and skipped so one bad file never stops the
 * site from starting.
 */
export async function loadMountedManifest(): Promise<MountedRulesets> {
  let manifest: MountedManifest;
  try {
    const response = await fetch(MOUNTED_MANIFEST_PATH);
    if (response.status === 404) {
      return { manifest: EMPTY_MANIFEST, packages: [] };
    }
    if (!response.ok) {
      throw new Error(`manifest request failed with HTTP ${response.status}`);
    }
    manifest = parseManifest(await response.json());
  } catch (e) {
    logSkipped(e);
    return { manifest: EMPTY_MANIFEST, packages: [] };
  }

  const refs = [
    ...(manifest.ruleset ? [manifest.ruleset] : []),
    ...manifest.expansions,
  ];
  const packages: MountedPackage[] = [];
  const seenIds = new Set<string>();
  const seenPaths = new Set<string>();

  for (const ref of refs) {
    if (seenIds.has(ref.id)) {
      logSkipped(new Error(`duplicate mounted package id skipped: ${ref.id}`));
      continue;
    }
    let url: URL;
    try {
      url = mountedPackageUrl(ref.path);
    } catch (e) {
      logSkipped(e);
      continue;
    }
    if (seenPaths.has(url.pathname)) {
      logSkipped(new Error(`duplicate mounted package path skipped: ${ref.path}`));
      continue;
    }

    try {
      const response = await fetch(url.pathname);
      if (!response.ok) {
        throw new Error(`${ref.path}: HTTP ${response.status}`);
      }
      const data: unknown = await response.json();
      const error = packageValidationError(data, ref);
      if (error) throw new Error(error);
      if (isRecord(data) && "x-branding" in data) {
        // Retired with the replace-the-base mode (#298): logged, not used.
        logSkipped(new Error(`${ref.id}: x-branding ignored`));
      }
      packages.push({
        ref,
        data: data as Datasworn.Ruleset | Datasworn.Expansion,
      });
      seenIds.add(ref.id);
      seenPaths.add(url.pathname);
    } catch (e) {
      logSkipped(e);
    }
  }

  return { manifest, packages };
}
