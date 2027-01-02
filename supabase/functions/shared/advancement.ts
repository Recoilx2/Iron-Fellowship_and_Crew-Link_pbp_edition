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
    const firstAt = new Map<string, number>();
    from.forEach((id: unknown, index) => {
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
    const upper = fromLength !== undefined && fromLength >= 1 ? fromLength : undefined;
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

/**
 * The groups of assets that advance from one another, directly or
 * through others (Tarjan's strongly connected components, iterative so a
 * long chain cannot overflow the stack). A group of one asset is not a
 * cycle here: an asset listing itself is reported on its own.
 */
function cycles(edges: Map<string, string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const groups: string[][] = [];
  let counter = 0;

  for (const root of edges.keys()) {
    if (index.has(root)) continue;
    const work: { node: string; next: number }[] = [{ node: root, next: 0 }];
    index.set(root, counter);
    low.set(root, counter);
    counter += 1;
    stack.push(root);
    onStack.add(root);
    while (work.length > 0) {
      const frame = work[work.length - 1];
      const targets = edges.get(frame.node) ?? [];
      if (frame.next < targets.length) {
        const target = targets[frame.next];
        frame.next += 1;
        if (!index.has(target)) {
          index.set(target, counter);
          low.set(target, counter);
          counter += 1;
          stack.push(target);
          onStack.add(target);
          work.push({ node: target, next: 0 });
        } else if (onStack.has(target)) {
          low.set(
            frame.node,
            Math.min(low.get(frame.node) ?? 0, index.get(target) ?? 0),
          );
        }
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) {
        low.set(
          parent.node,
          Math.min(low.get(parent.node) ?? 0, low.get(frame.node) ?? 0),
        );
      }
      if (low.get(frame.node) === index.get(frame.node)) {
        const group: string[] = [];
        let member: string | undefined;
        do {
          member = stack.pop();
          if (member === undefined) break;
          onStack.delete(member);
          group.push(member);
        } while (member !== frame.node);
        if (group.length > 1) groups.push(group);
      }
    }
  }
  return groups;
}

/**
 * Every problem with a stored `advancement` value, one line each, each
 * beginning with its path (`settings.advancement[3].from[1]: ...`). The
 * value must be a list of entries; the asset ids must exist in
 * `assetIds`; no entry lists its own asset in `from` or repeats an asset
 * in it; no two entries share an `asset`; `count` and `xp` are in range;
 * no cycle of assets advancing from one another; no unknown keys.
 * `settingsPath` is where the settings sit in the file, so the lines name
 * the file's own path (`settings` in the wrapper, `x-mechanics` in a
 * bare Datasworn file). Problems come in entry order, cycles last.
 */
export function advancementProblems(
  value: unknown,
  assetIds: ReadonlySet<string>,
  settingsPath: string = WRAPPER_SETTINGS_PATH,
): string[] {
  const base = `${settingsPath}.${ADVANCEMENT_SETTING}`;
  if (!Array.isArray(value)) {
    return [`${base}: must be a list of advancement paths`];
  }
  const problems: string[] = [];
  const entryOf = new Map<string, number>();
  const edges = new Map<string, string[]>();

  value.forEach((entry: unknown, index) => {
    const at = `${base}[${index}]`;
    problems.push(...entryProblems(entry, at, { unknownKeys: true, assetIds }));
    if (!isRecord(entry) || !isAssetId(entry.asset)) return;
    const earlier = entryOf.get(entry.asset);
    if (earlier === undefined) {
      entryOf.set(entry.asset, index);
    } else {
      problems.push(
        `${at}.asset: ${JSON.stringify(entry.asset)} is already advanced into by ${base}[${earlier}]`,
      );
    }
    const targets = edges.get(entry.asset) ?? [];
    if (Array.isArray(entry.from)) {
      for (const id of entry.from) {
        if (isAssetId(id) && id !== entry.asset && !targets.includes(id)) {
          targets.push(id);
        }
      }
    }
    edges.set(entry.asset, targets);
  });

  const found = cycles(edges).map((group) => {
    const members = group
      .filter((id) => entryOf.has(id))
      .sort(
        (a, b) =>
          (entryOf.get(a) ?? 0) - (entryOf.get(b) ?? 0),
      );
    return { first: entryOf.get(members[0]) ?? 0, members };
  });
  found.sort((a, b) => a.first - b.first);
  for (const { first, members } of found) {
    problems.push(
      `${base}[${first}]: cycle, these assets advance from one another: ${members
        .map((id) => JSON.stringify(id))
        .join(", ")}`,
    );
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
