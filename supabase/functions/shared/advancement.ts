/**
 * Advancement paths (spec #1389, task 4): the ruleset setting that says an
 * asset is advanced into from other assets, at an experience cost. It lives
 * in the ruleset's mechanics settings (`x-mechanics` in a bare Datasworn
 * file, `settings` in the ruleset file's wrapper), so plain Datasworn keeps
 * validating.
 *
 * Pure functions with no imports, like the rest of this folder, so the
 * browser, the check tool and the functions server read one set of rules.
 * Nothing here throws: `advancementProblems` returns every problem as a
 * line that begins with its path, and `normalizeAdvancement` reads a stored
 * value leniently for play.
 */

/** The name of the ruleset setting that holds the paths. */
export const ADVANCEMENT_SETTING = "advancement";

/** The most assets one path can list in `from`. */
export const ADVANCEMENT_MAX_FROM = 50;

/** The most experience one path can cost. */
export const ADVANCEMENT_MAX_XP = 100;

/**
 * One advancement path: an asset that can be advanced into. A character
 * qualifies when at least `count` (default 1) different assets among
 * `from` are fully upgraded, meaning every ability is marked; the path
 * then costs `xp` experience.
 */
export interface AdvancementPath {
  /** The Datasworn id of the asset advanced into. */
  asset: string;
  /** Datasworn ids of the assets it advances from: 1 to 50. */
  from: string[];
  /** How many of `from` must be fully upgraded; 1 when absent. */
  count?: number;
  /** The experience spent: a whole number from 0 to 100. */
  xp: number;
}

/** Where a bare Datasworn file keeps its mechanics settings. */
export const BARE_SETTINGS_PATH = "x-mechanics";

/** Where the ruleset file's wrapper keeps its settings. */
export const WRAPPER_SETTINGS_PATH = "settings";

const ENTRY_KEYS: readonly string[] = ["asset", "from", "count", "xp"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAssetId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isWholeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

/** How many of a path's `from` assets must be fully upgraded. */
export function requiredCount(path: Pick<AdvancementPath, "count">): number {
  return path.count ?? 1;
}

/**
 * The items a Datasworn section holds (moves, oracle tables or assets):
 * each collection's `contents`, with nested `collections` searched too,
 * in document order. Anything not shaped like a section holds none.
 */
export function collectionItems(section: unknown): Record<string, unknown>[] {
  const found: Record<string, unknown>[] = [];
  const pending: unknown[] = isRecord(section)
    ? Object.values(section).reverse()
    : [];
  while (pending.length > 0) {
    const collection = pending.pop();
    if (!isRecord(collection)) continue;
    if (isRecord(collection.contents)) {
      for (const item of Object.values(collection.contents)) {
        if (isRecord(item)) found.push(item);
      }
    }
    if (isRecord(collection.collections)) {
      pending.push(...Object.values(collection.collections).reverse());
    }
  }
  return found;
}

/** The Datasworn ids of every asset in a package's content. */
export function assetIdsOf(content: unknown): Set<string> {
  const ids = new Set<string>();
  if (!isRecord(content)) return ids;
  for (const asset of collectionItems(content.assets)) {
    if (typeof asset._id === "string") ids.add(asset._id);
  }
  return ids;
}

interface EntryCheck {
  /** Also flag keys beyond the four this shape knows. */
  unknownKeys: boolean;
  /** The asset ids that exist; undefined skips the existence checks. */
  assetIds?: ReadonlySet<string>;
}

/** Every problem with one entry on its own (not against the other entries). */
function entryProblems(
  entry: unknown,
  at: string,
  check: EntryCheck,
): string[] {
  if (!isRecord(entry)) {
    return [`${at}: must be an object with asset, from, count and xp`];
  }
  const problems: string[] = [];
  const { assetIds } = check;
  if (check.unknownKeys) {
    for (const key of Object.keys(entry)) {
      if (!ENTRY_KEYS.includes(key)) {
        problems.push(
          `${at}.${key}: unknown key (an entry has asset, from, count and xp)`,
        );
      }
    }
  }

  const { asset, from, count, xp } = entry;
  if (!isAssetId(asset)) {
    problems.push(`${at}.asset: must be an asset id`);
  } else if (assetIds && !assetIds.has(asset)) {
    problems.push(`${at}.asset: unknown asset ${JSON.stringify(asset)}`);
  }

  let fromLength: number | undefined;
  if (!Array.isArray(from)) {
    problems.push(`${at}.from: must be a list of asset ids`);
  } else {
    fromLength = from.length;
    if (from.length < 1 || from.length > ADVANCEMENT_MAX_FROM) {
      problems.push(
        `${at}.from: must list 1 to ${ADVANCEMENT_MAX_FROM} assets, found ${from.length}`,
      );
    }
    // Only the first 50 ids are checked: a longer list is reported once
    // above, and checking every id of a huge one would be wasted work.
    const firstAt = new Map<string, number>();
    from.slice(0, ADVANCEMENT_MAX_FROM).forEach((id: unknown, index) => {
      const here = `${at}.from[${index}]`;
      if (!isAssetId(id)) {
        problems.push(`${here}: must be an asset id`);
        return;
      }
      if (assetIds && !assetIds.has(id)) {
        problems.push(`${here}: unknown asset ${JSON.stringify(id)}`);
      }
      if (id === asset) {
        problems.push(`${here}: an asset cannot advance from itself`);
      }
      const earlier = firstAt.get(id);
      if (earlier === undefined) {
        firstAt.set(id, index);
      } else {
        problems.push(`${here}: duplicate of from[${earlier}]`);
      }
    });
  }

  if (count !== undefined) {
    const upper =
      fromLength !== undefined && fromLength >= 1
        ? Math.min(fromLength, ADVANCEMENT_MAX_FROM)
        : undefined;
    if (
      !isWholeNumber(count) ||
      count < 1 ||
      (upper !== undefined && count > upper)
    ) {
      problems.push(
        `${at}.count: must be a whole number from 1 to ${
          upper === undefined ? "the length of from" : upper
        }`,
      );
    }
  }

  if (xp === undefined) {
    problems.push(`${at}.xp: is required`);
  } else if (!isWholeNumber(xp) || xp < 0 || xp > ADVANCEMENT_MAX_XP) {
    problems.push(
      `${at}.xp: must be a whole number from 0 to ${ADVANCEMENT_MAX_XP}`,
    );
  }
  return problems;
}

/** The ids of an entry's `from` that the checks read: distinct, first 50, not its own asset. */
function sourceIds(entry: Record<string, unknown>): string[] {
  if (!Array.isArray(entry.from) || !isAssetId(entry.asset)) return [];
  const ids = new Set<string>();
  for (const id of entry.from.slice(0, ADVANCEMENT_MAX_FROM)) {
    if (isAssetId(id) && id !== entry.asset) ids.add(id);
  }
  return [...ids];
}

/** How many problem lines `advancementProblems` reports before "and N more". */
export const ADVANCEMENT_MAX_PROBLEMS = 200;

const MAX_NAMED_ASSETS = 5;

function namedAssets(ids: string[]): string {
  const shown = ids.slice(0, MAX_NAMED_ASSETS).map((id) => JSON.stringify(id));
  const more = ids.length - shown.length;
  return more > 0 ? `${shown.join(", ")} and ${more} more` : shown.join(", ");
}

/**
 * Entries whose asset can never be reached. An asset is unlockable when
 * it has no advancement entry of its own, or when at least `count` of the
 * assets in its `from` are unlockable. The fixed point is found by
 * counting, queue-first, in time linear in the number of ids listed: an
 * asset that is only reached through a loop of entries that each need
 * the others (every one needing all of its sources, or the sources that
 * remain needing it) is never unlockable. A loop with another way in
 * (enough of its sources unlockable without going round) passes. Only
 * entries without problems of their own are read, so a problem is not
 * reported twice.
 */
function unreachableProblems(
  entries: { index: number; entry: Record<string, unknown> }[],
  base: string,
): string[] {
  const needs = new Map<string, { index: number; count: number; from: string[] }>();
  for (const { index, entry } of entries) {
    const asset = entry.asset as string;
    if (needs.has(asset)) continue;
    const from = sourceIds(entry);
    if (from.length === 0) continue;
    const count = isWholeNumber(entry.count) && entry.count >= 1 ? entry.count : 1;
    needs.set(asset, { index, count: Math.min(count, from.length), from });
  }

  const unlockable = new Set<string>();
  const waiting = new Map<string, string[]>();
  for (const [asset, { from }] of needs) {
    for (const id of from) {
      if (!needs.has(id)) unlockable.add(id);
      const list = waiting.get(id);
      if (list) list.push(asset);
      else waiting.set(id, [asset]);
    }
  }
  const have = new Map<string, number>();
  const queue = [...unlockable];
  for (let next = 0; next < queue.length; next += 1) {
    for (const asset of waiting.get(queue[next]) ?? []) {
      if (unlockable.has(asset)) continue;
      const got = (have.get(asset) ?? 0) + 1;
      have.set(asset, got);
      if (got >= (needs.get(asset)?.count ?? 1)) {
        unlockable.add(asset);
        queue.push(asset);
      }
    }
  }

  const problems: { index: number; line: string }[] = [];
  for (const [asset, { index, count, from }] of needs) {
    if (unlockable.has(asset)) continue;
    const stuck = from.filter((id) => !unlockable.has(id));
    problems.push({
      index,
      line:
        `${base}[${index}]: ${JSON.stringify(asset)} can never be unlocked: ` +
        `it needs ${count} of its from assets, but only ${from.length - stuck.length} can ever be unlocked ` +
        `(these never can: ${namedAssets(stuck)})`,
    });
  }
  return problems.sort((a, b) => a.index - b.index).map(({ line }) => line);
}

/**
 * Every problem with a stored `advancement` value, one line each, each
 * beginning with its path (`settings.advancement[3].from[1]: ...`). The
 * value must be a list of entries; the asset ids must exist in
 * `assetIds`; no entry lists its own asset in `from` or repeats an asset
 * in it; no two entries share an `asset`; `count` and `xp` are in range;
 * every entry's asset can be unlocked (see `unreachableProblems`: this
 * replaces a plain "no cycles" rule, which refused a loop that has
 * another way in); no unknown keys. `null` reads as none. A `from` over
 * 50 ids is reported once and only its first 50 are read. After
 * 200 problem lines the rest are summed up as "and N more problems".
 * `settingsPath` is where the settings sit in the file, so the lines name
 * the file's own path (`settings` in the wrapper, `x-mechanics` in a
 * bare Datasworn file). Problems come in entry order, unreachable
 * assets last.
 */
export function advancementProblems(
  value: unknown,
  assetIds: ReadonlySet<string>,
  settingsPath: string = WRAPPER_SETTINGS_PATH,
): string[] {
  const base = `${settingsPath}.${ADVANCEMENT_SETTING}`;
  // null reads as none, as the read path does.
  if (value === null) return [];
  if (!Array.isArray(value)) {
    return [`${base}: must be a list of advancement paths`];
  }
  const problems: string[] = [];
  const firstIndexOf = new Map<string, number>();
  const readable: { index: number; entry: Record<string, unknown> }[] = [];

  value.forEach((entry: unknown, index) => {
    const at = `${base}[${index}]`;
    const own = entryProblems(entry, at, { unknownKeys: true, assetIds });
    problems.push(...own);
    if (!isRecord(entry) || !isAssetId(entry.asset)) return;
    const earlier = firstIndexOf.get(entry.asset);
    if (earlier === undefined) {
      firstIndexOf.set(entry.asset, index);
      if (own.length === 0) readable.push({ index, entry });
    } else {
      problems.push(
        `${at}.asset: ${JSON.stringify(entry.asset)} is already advanced into by ${base}[${earlier}]`,
      );
    }
  });
  problems.push(...unreachableProblems(readable, base));

  if (problems.length > ADVANCEMENT_MAX_PROBLEMS) {
    const more = problems.length - ADVANCEMENT_MAX_PROBLEMS;
    problems.length = ADVANCEMENT_MAX_PROBLEMS;
    problems.push(`${base}: and ${more} more problems`);
  }
  return problems;
}

/**
 * Reads a stored `advancement` value for play, leniently: anything but a
 * list reads as none, an entry with a problem of its own is left out, and
 * a later entry for an asset already advanced into is left out. Unknown
 * keys are dropped. `count` stays absent when it was (read it with
 * `requiredCount`). Import refuses a file with any of these problems, so
 * this only matters for a value stored some other way.
 */
export function normalizeAdvancement(stored: unknown): AdvancementPath[] {
  if (!Array.isArray(stored)) return [];
  const paths: AdvancementPath[] = [];
  const seen = new Set<string>();
  stored.forEach((entry: unknown, index) => {
    if (entryProblems(entry, `[${index}]`, { unknownKeys: false }).length > 0) {
      return;
    }
    const { asset, from, count, xp } = entry as AdvancementPath;
    if (seen.has(asset)) return;
    seen.add(asset);
    paths.push({
      asset,
      from: [...from],
      ...(count === undefined ? {} : { count }),
      xp,
    });
  });
  return paths;
}
