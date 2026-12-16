import { AskTheOracle } from "config/system.config";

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
 * The journey prompt (#341): every `hexes` hexes the party token
 * travels within a location, prompt the party to roll the move named
 * by `moveId`. Posting that prompt is a later ticket (#346); this
 * setting only counts the travel.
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
}

export type RulesetSettingName = keyof RulesetSettingsValues;

export type RulesetSettingType = "number" | "boolean" | "string" | "array" | "object";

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

const ironswornProgressTracks = ["Combat", "Vow", "Journey"];
const starforgedProgressTracks = [
  "Combat",
  "Vow",
  "Expedition",
  "Connection",
  "Scene Challenge",
];

function shippedProgressTracks(ruleset: RulesetSettingsSource): string[] {
  const packageId = ruleset.package?._id ?? ruleset.id;
  return [
    ...(packageId === "starforged"
      ? starforgedProgressTracks
      : ironswornProgressTracks),
  ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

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
 * The registry of ruleset settings (#274): today's `x-mechanics` knobs as
 * named settings with defaults. A stored ruleset's `settings` (a database
 * row's, or a config file's `x-mechanics`) hold only values that differ;
 * everything else reads its default. Later specs add their settings here.
 */
export const RULESET_SETTINGS: readonly AnyRulesetSettingDefinition[] = [
  {
    name: "actionTotalCap",
    type: "number",
    description: "Cap on an action roll's total.",
    default: 10,
    normalize: (stored, fallback) =>
      typeof stored === "number" &&
      Number.isInteger(stored) &&
      stored > 0
        ? stored
        : fallback,
  },
  {
    name: "momentumBurn",
    type: "object",
    description: "Momentum burn and the momentum track's range.",
    default: {
      enabled: true,
      min: -6,
      max: 10,
      startingValue: 2,
      liftOnTie: false,
      negativeMomentumCancels: true,
    },
    normalize: normalizeMomentumBurn,
  },
  {
    name: "progressTracks",
    type: "array",
    description: "Labels of the progress tracks a character starts with.",
    default: shippedProgressTracks,
    normalize: (stored, fallback) =>
      Array.isArray(stored) &&
      stored.length > 0 &&
      stored.every(
        (track) => typeof track === "string" && track.trim().length > 0,
      )
        ? [...(stored as string[])]
        : fallback,
  },
  {
    name: "oracleThresholds",
    type: "object",
    description:
      "Ask-the-oracle odds overridden to Datasworn oracle table ids, merged over the shipped ids.",
    default: {},
    normalize: normalizeOracleThresholds,
  },
  {
    name: "journeyPrompt",
    type: "object",
    description:
      "Every N hexes the party token travels, prompt the party to roll this move. Off until a ruleset sets both.",
    default: null,
    normalize: normalizeJourneyPrompt,
  },
];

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
  activeRulesetId?: string;
  baseRuleset?: RulesetSettingsSource["package"];
  rulesetSettings?: Record<string, unknown> | null;
}): RulesetSettingsSource {
  return {
    id: rules.activeRulesetId,
    package: rules.baseRuleset,
    settings: rules.rulesetSettings,
  };
}
