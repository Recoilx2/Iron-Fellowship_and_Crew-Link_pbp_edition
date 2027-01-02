import { AskTheOracle } from "config/system.config";
import { isRecord } from "functions/isRecord";
// The settings' definitions (names, types, defaults, descriptions) live
// in the shared ruleset-change module (#311), so the functions server
// reads the same registry the browser does; this file keeps the accessor
// and adds each setting's normalizer to the shared definitions.
import {
  RULESET_SETTINGS as RULESET_SETTING_DEFINITIONS,
  type RulesetSettingType as SharedRulesetSettingType,
} from "../../supabase/functions/shared/rulesetChanges";
import {
  normalizeAdvancement,
  type AdvancementPath,
} from "../../supabase/functions/shared/advancement";

export type { AdvancementPath };

/** Momentum-burn settings. The defaults are Ironsworn's rules. */
export interface MomentumBurnSettings {
  enabled: boolean;
  min: number;
  max: number;
  startingValue: number;
  /** Burn lifts on a tie with a challenge die instead of needing to beat it. */
  liftOnTie: boolean;
  negativeMomentumCancels: boolean;
}

/**
 * The journey prompt (#341/#346): every `hexes` hexes the party token
 * travels within a location, prompt the party to roll the move named
 * by `moveId`.
 */
export interface JourneyPromptSetting {
  hexes: number;
  moveId: string;
}

/** Every value a ruleset setting can hold, keyed by the setting's name. */
export interface RulesetSettingsValues {
  actionTotalCap: number;
  momentumBurn: MomentumBurnSettings;
  progressTracks: string[];
  /** Ask-the-oracle odds to Datasworn oracle table ids. */
  oracleThresholds: Partial<Record<AskTheOracle, string>>;
  /** The journey prompt, or null when the ruleset turns it off. */
  journeyPrompt: JourneyPromptSetting | null;
  /**
   * Datasworn ids of the retired assets (#740): removed by the
   * ruleset's creator while someone held them. Like a content filter
   * it filters choices only, never what someone already has.
   */
  retiredAssets: string[];
  /**
   * Advancement paths (#1389): assets a character can advance into from
   * other, fully upgraded assets, at an experience cost.
   */
  advancement: AdvancementPath[];
}

export type RulesetSettingName = keyof RulesetSettingsValues;

export type RulesetSettingType = SharedRulesetSettingType;

/**
 * What the accessor reads: a loaded ruleset as the catalogue's `load`
 * returns it (its package content and raw setting values), or the pieces
 * of one the rules store holds. Anything missing reads as no values.
 */
export interface RulesetSettingsSource {
  id?: string;
  package?: { _id: string; title: string } | null;
  settings?: Record<string, unknown> | null;
}

/**
 * One named setting: its type and description, and its default. The
 * default is a value, or a function of the loaded ruleset for settings
 * whose default depends on the ruleset's content (later specs use this
 * for e.g. "on when the ruleset includes cursed tables"). `normalize`
 * turns a stored value (which may be partial, as a config file's
 * `x-mechanics` momentum burn is) into the full value, falling back to
 * the default for a malformed stored value.
 */
export interface RulesetSettingDefinition<
  Name extends RulesetSettingName = RulesetSettingName,
  Value = RulesetSettingsValues[Name],
> {
  name: Name;
  type: RulesetSettingType;
  description: string;
  default: Value | ((ruleset: RulesetSettingsSource) => Value);
  normalize?: (stored: unknown, fallback: Value) => Value;
}

type AnyRulesetSettingDefinition = {
  [Name in RulesetSettingName]: RulesetSettingDefinition<
    Name,
    RulesetSettingsValues[Name]
  >;
}[RulesetSettingName];

function normalizeMomentumBurn(
  stored: unknown,
  fallback: MomentumBurnSettings,
): MomentumBurnSettings {
  if (!isRecord(stored)) {
    return fallback;
  }
  const merged = { ...fallback };
  for (const key of ["enabled", "liftOnTie", "negativeMomentumCancels"] as const) {
    const value = stored[key];
    if (value !== undefined) {
      if (typeof value !== "boolean") {
        return fallback;
      }
      merged[key] = value;
    }
  }
  for (const key of ["min", "max", "startingValue"] as const) {
    const value = stored[key];
    if (value !== undefined) {
      if (typeof value !== "number" || !Number.isFinite(value)) {
        return fallback;
      }
      merged[key] = value;
    }
  }
  return merged.min < merged.max ? merged : fallback;
}

function normalizeOracleThresholds(
  stored: unknown,
  fallback: RulesetSettingsValues["oracleThresholds"],
): RulesetSettingsValues["oracleThresholds"] {
  if (!isRecord(stored)) {
    return fallback;
  }
  const thresholds: RulesetSettingsValues["oracleThresholds"] = {};
  for (const [key, oracleId] of Object.entries(stored)) {
    if (
      !Object.values(AskTheOracle).includes(key as AskTheOracle) ||
      typeof oracleId !== "string" ||
      oracleId.trim().length === 0
    ) {
      return fallback;
    }
    thresholds[key as AskTheOracle] = oracleId;
  }
  return thresholds;
}

function normalizeJourneyPrompt(
  stored: unknown,
  fallback: JourneyPromptSetting | null,
): JourneyPromptSetting | null {
  if (!isRecord(stored)) {
    return fallback;
  }
  const { hexes, moveId } = stored;
  if (
    typeof hexes !== "number" ||
    !Number.isInteger(hexes) ||
    hexes <= 0 ||
    typeof moveId !== "string" ||
    moveId.trim().length === 0
  ) {
    return fallback;
  }
  return { hexes, moveId };
}

/**
 * How each setting's stored value is read back, keyed by name. These stay
 * browser-side with the accessor: normalizing `oracleThresholds` knows
 * the ask-the-oracle odds, which are this app's, not the shared module's.
 */
const normalizeByName: {
  [Name in RulesetSettingName]: (
    stored: unknown,
    fallback: RulesetSettingsValues[Name],
  ) => RulesetSettingsValues[Name];
} = {
  actionTotalCap: (stored, fallback) =>
    typeof stored === "number" &&
    Number.isInteger(stored) &&
    stored > 0
      ? stored
      : fallback,
  momentumBurn: normalizeMomentumBurn,
  progressTracks: (stored, fallback) =>
    Array.isArray(stored) &&
    stored.length > 0 &&
    stored.every(
      (track) => typeof track === "string" && track.trim().length > 0,
    )
      ? [...(stored as string[])]
      : fallback,
  oracleThresholds: normalizeOracleThresholds,
  journeyPrompt: normalizeJourneyPrompt,
  retiredAssets: (stored, fallback) =>
    Array.isArray(stored) &&
    stored.every((id) => typeof id === "string" && id.trim().length > 0)
      ? [...(stored as string[])]
      : fallback,
  advancement: (stored, fallback) =>
    Array.isArray(stored) ? normalizeAdvancement(stored) : fallback,
};

/**
 * One registry entry: the shared definition for a setting, plus its
 * normalizer. A setting renamed or dropped in the shared module fails
 * here at load instead of silently losing its normalizer, and the count
 * check below fails when the shared module grows a setting this registry
 * has not taken up. The one cast is the shared default (`unknown` there)
 * read as this setting's value type, which the accessor resolves.
 */
function definitionFor<Name extends RulesetSettingName>(
  name: Name,
): RulesetSettingDefinition<Name> {
  const definition = RULESET_SETTING_DEFINITIONS.find(
    (candidate) => candidate.name === name,
  );
  if (!definition) {
    throw new Error(`Shared ruleset settings have no definition for ${name}`);
  }
  return {
    name,
    type: definition.type,
    description: definition.description,
    default: definition.default,
    normalize: normalizeByName[name],
  } as RulesetSettingDefinition<Name>;
}

/**
 * The registry of ruleset settings (#274): today's `x-mechanics` knobs as
 * named settings with defaults. A stored ruleset's `settings` (a database
 * row's, or a config file's `x-mechanics`) hold only values that differ;
 * everything else reads its default. Later specs add their settings here.
 * The definitions themselves (names, types, defaults, descriptions) live
 * in the shared ruleset-change module (#311) so the server reads the same
 * registry; this re-export adds each setting's normalizer to them.
 */
export const RULESET_SETTINGS: readonly AnyRulesetSettingDefinition[] = [
  definitionFor("actionTotalCap"),
  definitionFor("momentumBurn"),
  definitionFor("progressTracks"),
  definitionFor("oracleThresholds"),
  definitionFor("journeyPrompt"),
  definitionFor("retiredAssets"),
  definitionFor("advancement"),
];

if (RULESET_SETTINGS.length !== RULESET_SETTING_DEFINITIONS.length) {
  throw new Error(
    "Shared ruleset settings and this registry disagree on the setting names",
  );
}

const definitionsByName = new Map<string, AnyRulesetSettingDefinition>(
  RULESET_SETTINGS.map((setting) => [setting.name, setting]),
);

/** Shallow-copies arrays and flat objects so callers cannot mutate a default. */
function cloneSetting<Value>(value: Value): Value {
  if (Array.isArray(value)) {
    return [...value] as Value;
  }
  if (isRecord(value)) {
    return { ...value } as Value;
  }
  return value;
}

function resolvedDefault(
  setting: AnyRulesetSettingDefinition,
  ruleset: RulesetSettingsSource,
): unknown {
  return cloneSetting(
    typeof setting.default === "function"
      ? (setting.default as (source: RulesetSettingsSource) => unknown)(ruleset)
      : setting.default,
  );
}

/**
 * The one accessor (#274): a loaded ruleset's value for a named setting,
 * from its stored settings when it carries one, else the setting's
 * default. A missing ruleset reads every default.
 */
export function settingFor<Name extends RulesetSettingName>(
  ruleset: RulesetSettingsSource | undefined | null,
  name: Name,
): RulesetSettingsValues[Name] {
  const setting = definitionsByName.get(name);
  if (!setting) {
    throw new Error(`Unknown ruleset setting: ${name}`);
  }
  const source = ruleset ?? {};
  const fallback = resolvedDefault(setting, source);
  const settings = isRecord(source.settings) ? source.settings : undefined;
  const stored = settings?.[name];
  if (stored === undefined) {
    return fallback as RulesetSettingsValues[Name];
  }
  const normalize = setting.normalize as
    | ((stored: unknown, fallback: unknown) => unknown)
    | undefined;
  const normalized = normalize
    ? normalize(stored, fallback)
    : cloneSetting(stored);
  return normalized as RulesetSettingsValues[Name];
}

let readCurrentRuleset: (() => RulesetSettingsSource | undefined) | undefined;

/**
 * The rules store registers this after creation, so readers that act for
 * "the current ruleset" (the rollers and the burn helper, which run
 * outside React) go through the store without importing it. The store
 * cannot be imported here: it builds the rules from these settings.
 */
export function registerCurrentRulesetReader(
  reader: (() => RulesetSettingsSource | undefined) | undefined,
): void {
  readCurrentRuleset = reader;
}

/** The ruleset currently loaded in the store, if it has loaded one. */
export function getCurrentRuleset(): RulesetSettingsSource | undefined {
  return readCurrentRuleset?.();
}

/**
 * The one place the rules slice's fields become a settings source, so a
 * caller cannot hand-build the trio and forget (or misname) `settings`.
 * The slice's own field names are the input names; the resolver, which
 * is handed its inputs rather than the slice, passes the same trio.
 */
export function rulesetSourceFromRules(rules: {
  loadedRulesetId?: string;
  baseRuleset?: RulesetSettingsSource["package"];
  rulesetSettings?: Record<string, unknown> | null;
}): RulesetSettingsSource {
  return {
    id: rules.loadedRulesetId,
    package: rules.baseRuleset,
    settings: rules.rulesetSettings,
  };
}
