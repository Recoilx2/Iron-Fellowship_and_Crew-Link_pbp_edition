import {
  requiredCount,
  type AdvancementPath,
} from "../../supabase/functions/shared/advancement";

/**
 * What the sheet needs to know about one asset a character holds to
 * decide whether it advances (#1389): pure data, so the rules below run
 * without a store or a ruleset loaded.
 */
export interface HeldAsset {
  /** The stored row's id: the key the assets store holds it under. */
  rowId: string;
  /** The asset's Datasworn id. */
  id: string;
  /** Advanced out of already: kept on the sheet, used up for advancing. */
  completed: boolean;
  /** Every ability marked. An asset the ruleset lacks is never fully upgraded. */
  fullyUpgraded: boolean;
}

/** Why a path is not open to the character, most basic first. */
export type AdvancementBlocker =
  /** The character holds the asset the path leads to (completed or not). */
  | "already-held"
  /** Fewer of the `from` assets are held, and not yet completed, than the path needs. */
  | "missing-assets"
  /** Enough are held, but fewer than needed have every ability marked. */
  | "not-upgraded"
  /** The unspent experience is below the path's cost. */
  | "not-enough-xp";

export interface AdvancementOption {
  path: AdvancementPath;
  /** No blockers: the sheet offers Advance. */
  eligible: boolean;
  blockers: AdvancementBlocker[];
  /**
   * The assets an advance would mark completed: the first `count` of the
   * path's `from` (in its order) that are held, open and fully upgraded.
   * Empty when the path is not eligible.
   */
  fromRowIds: string[];
  fromIds: string[];
}

/** Experience not yet spent; never negative. */
export function unspentExperience(
  experience: { earned?: number; spent?: number } | undefined,
): number {
  return Math.max(0, (experience?.earned ?? 0) - (experience?.spent ?? 0));
}

/**
 * Whether every ability of an asset is marked. An ability the ruleset
 * marks as always on counts as marked, as the asset card shows it.
 */
export function isFullyUpgraded(
  abilities: readonly { enabled: boolean }[],
  enabledAbilities: Record<number, boolean> | undefined,
): boolean {
  return abilities.every(
    (ability, index) => ability.enabled || enabledAbilities?.[index] === true,
  );
}

/** The marked abilities a new asset starts with: the ones that are always on. */
export function defaultEnabledAbilities(
  abilities: readonly { enabled: boolean }[],
): Record<number, boolean> {
  const enabled: Record<number, boolean> = {};
  abilities.forEach((ability, index) => {
    enabled[index] = ability.enabled;
  });
  return enabled;
}

/**
 * Works out every advancement path against what the character holds and
 * has unspent, in the order the ruleset lists them. `held` is in sheet
 * order: when the character holds one asset twice, the first row is the
 * one used.
 */
export function advancementOptions(
  paths: readonly AdvancementPath[],
  held: readonly HeldAsset[],
  unspentXp: number,
): AdvancementOption[] {
  const heldIds = new Set(held.map((asset) => asset.id));
  return paths.map((path) => {
    const blockers: AdvancementBlocker[] = [];
    if (heldIds.has(path.asset)) {
      blockers.push("already-held");
    }

    const need = requiredCount(path);
    const open: HeldAsset[] = [];
    const usable: HeldAsset[] = [];
    for (const id of path.from) {
      const asset = held.find((entry) => entry.id === id && !entry.completed);
      if (!asset) continue;
      open.push(asset);
      if (asset.fullyUpgraded) usable.push(asset);
    }
    if (open.length < need) {
      blockers.push("missing-assets");
    } else if (usable.length < need) {
      blockers.push("not-upgraded");
    }
    if (unspentXp < path.xp) {
      blockers.push("not-enough-xp");
    }

    const eligible = blockers.length === 0;
    const used = eligible ? usable.slice(0, need) : [];
    return {
      path,
      eligible,
      blockers,
      fromRowIds: used.map((asset) => asset.rowId),
      fromIds: used.map((asset) => asset.id),
    };
  });
}
