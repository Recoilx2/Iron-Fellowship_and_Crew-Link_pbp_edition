import { getSystem } from "hooks/useGameSystem";
import { GAME_SYSTEMS } from "types/GameSystems.type";

/** The ruleset config id used by the two shipped game systems. */
export const SHIPPED_RULESET_IDS: Record<string, string> = {
  [GAME_SYSTEMS.IRONSWORN]: "classic",
  [GAME_SYSTEMS.STARFORGED]: "starforged",
};

function configuredRulesetId(): string {
  const system = getSystem();
  return SHIPPED_RULESET_IDS[system] ?? system;
}

let replacingRulesetId: string | undefined;
let readStoreRulesetId: (() => string | undefined) | undefined;

/**
 * The rules store registers this after creation. The shim cannot import the
 * store directly (the store, branding and this module would form a cycle), so
 * it reads the store lazily through the reader instead.
 */
export function registerActiveRulesetIdReader(
  reader: () => string | undefined,
): void {
  readStoreRulesetId = reader;
}

/**
 * The id of the ruleset in use. The store's current id wins once it has one;
 * before then a mounted replacement pins it, and otherwise it follows the
 * configured game. This keeps today's callers working while they migrate.
 */
export function getActiveRulesetId(): string {
  return readStoreRulesetId?.() || replacingRulesetId || configuredRulesetId();
}

/**
 * The server-wide ruleset id: a mounted replacement pins it, otherwise it
 * follows the configured game. Branding reads this, never the store's
 * current id, so opening a campaign cannot rename the whole shell (#297;
 * #294 will source the site name from server config instead).
 */
export function getServerRulesetId(): string {
  return replacingRulesetId || configuredRulesetId();
}

export function setActiveRulesetId(id: string): void {
  replacingRulesetId = id;
}

/** Restores the configured id; used by tests and local development. */
export function resetActiveRulesetId(): void {
  replacingRulesetId = undefined;
}

export function isShippedRuleset(id = getActiveRulesetId()): boolean {
  return id === SHIPPED_RULESET_IDS[GAME_SYSTEMS.IRONSWORN] ||
    id === SHIPPED_RULESET_IDS[GAME_SYSTEMS.STARFORGED];
}

/** Shipped Starforged keeps its legacy/assets/world wording; replacements reuse Ironsworn defaults. */
export function isStarforgedRuleset(id = getActiveRulesetId()): boolean {
  return id === GAME_SYSTEMS.STARFORGED;
}

export function isIronswornRuleset(id = getActiveRulesetId()): boolean {
  return id === SHIPPED_RULESET_IDS[GAME_SYSTEMS.IRONSWORN];
}
