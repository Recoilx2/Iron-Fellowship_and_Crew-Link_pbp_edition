import {
  RULESET_SETTINGS,
  settingFor,
  type RulesetSettingName,
  type RulesetSettingsSource,
} from "config/rulesetSettings";
import { AskTheOracle } from "config/system.config";
import { isRecord } from "functions/isRecord";
import {
  normalizeAdvancement,
  requiredCount,
} from "../../supabase/functions/shared/advancement";

/** One setting as the page shows it: its name, a label and a sentence. */
export interface RulesetSettingSentence {
  /** The setting's name, as the registry and the stored settings key it. */
  name: string;
  label: string;
  /** The value in words: no braces, brackets or quotes. */
  text: string;
}

const CUSTOM_VALUE = "custom value";
const MINUS = "−";

function signed(value: number): string {
  return value < 0 ? `${MINUS}${Math.abs(value)}` : `${value}`;
}

function isWholeNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value);
}

function sentenceCase(words: string): string {
  const spaced = words.replace(/_/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** "Likely", "Small chance": the odds in words, in the order the app lists them. */
const ODDS_ORDER: AskTheOracle[] = [
  AskTheOracle.AlmostCertain,
  AskTheOracle.Likely,
  AskTheOracle.FiftyFifty,
  AskTheOracle.Unlikely,
  AskTheOracle.SmallChance,
];
const ODDS_LABELS: Record<AskTheOracle, string> = {
  [AskTheOracle.AlmostCertain]: "Almost certain",
  [AskTheOracle.Likely]: "Likely",
  [AskTheOracle.FiftyFifty]: "50/50",
  [AskTheOracle.Unlikely]: "Unlikely",
  [AskTheOracle.SmallChance]: "Small chance",
};

/** "Combat, Vow and Journey". */
export function joinInWords(items: string[]): string {
  if (items.length <= 1) {
    return items.join("");
  }
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * A Datasworn id's last part in words: ".../undertake_a_journey" reads
 * "Undertake a journey"; ".../companion/hawk" reads "Hawk".
 */
export function nameFromId(id: string): string {
  const last = id.split("/").filter(Boolean).pop() ?? id;
  return sentenceCase(last);
}

type Describer = (value: unknown) => string | undefined;

const LABELS: Record<RulesetSettingName, string> = {
  actionTotalCap: "Action total cap",
  momentumBurn: "Momentum burn",
  progressTracks: "Starting progress tracks",
  oracleThresholds: "Ask the Oracle odds",
  journeyPrompt: "Journey prompt",
  retiredAssets: "Retired assets",
  advancement: "Advancement paths",
};

/**
 * Each describer returns the value in words, or undefined when the value
 * is not shaped like the setting's own (which then reads as a custom value).
 */
const DESCRIBERS: Record<RulesetSettingName, Describer> = {
  actionTotalCap: (value) =>
    isWholeNumber(value) ? `an action total is capped at ${value}` : undefined,

  momentumBurn: (value) => {
    if (!isRecord(value)) {
      return undefined;
    }
    const { enabled, min, max, startingValue, liftOnTie, negativeMomentumCancels } =
      value;
    if (
      typeof enabled !== "boolean" ||
      typeof min !== "number" ||
      typeof max !== "number" ||
      typeof startingValue !== "number"
    ) {
      return undefined;
    }
    const parts = [
      enabled ? "on" : "off",
      `momentum runs from ${signed(min)} to ${signed(max)} and starts at ${signed(startingValue)}`,
    ];
    if (liftOnTie === true) {
      parts.push("a burn also lifts on a tie");
    }
    if (negativeMomentumCancels === false) {
      parts.push("negative momentum does not cancel a die");
    }
    return parts.join("; ");
  },

  progressTracks: (value) =>
    Array.isArray(value) && value.every((track) => typeof track === "string")
      ? value.length === 0
        ? "none"
        : joinInWords(value)
      : undefined,

  oracleThresholds: (value) => {
    if (!isRecord(value)) {
      return undefined;
    }
    const changed = ODDS_ORDER.filter((odds) => value[odds] !== undefined);
    if (changed.length === 0) {
      return "every odds uses the default oracle tables";
    }
    if (changed.length === ODDS_ORDER.length) {
      return "every odds uses other oracle tables";
    }
    return `${joinInWords(changed.map((odds) => ODDS_LABELS[odds]))} use other oracle tables; the rest use the default tables`;
  },

  journeyPrompt: (value) => {
    if (value === null) {
      return "off";
    }
    if (!isRecord(value)) {
      return undefined;
    }
    const { hexes, moveId } = value;
    if (!isWholeNumber(hexes) || hexes <= 0 || typeof moveId !== "string") {
      return undefined;
    }
    return `on; every ${hexes} ${hexes === 1 ? "hex" : "hexes"} the party travels, it is asked to roll ${nameFromId(moveId)}`;
  },

  retiredAssets: (value) =>
    Array.isArray(value) && value.every((id) => typeof id === "string")
      ? value.length === 0
        ? "None"
        : joinInWords(value.map(nameFromId))
      : undefined,

  advancement: (value) => {
    if (value === null) {
      return "None";
    }
    if (!Array.isArray(value)) {
      return undefined;
    }
    if (value.length === 0) {
      return "None";
    }
    const paths = normalizeAdvancement(value);
    if (paths.length !== value.length) {
      return undefined;
    }
    return paths
      .map(({ asset, from, count, xp }) => {
        const sources = joinInWords(from.map(nameFromId));
        const needs =
          from.length > 1
            ? `any ${requiredCount({ count })} of ${sources}`
            : sources;
        return `${nameFromId(asset)} from ${needs} for ${xp} experience`;
      })
      .join("; ");
  },
};

function isRegisteredName(name: string): name is RulesetSettingName {
  return Object.prototype.hasOwnProperty.call(LABELS, name);
}

/**
 * One setting's value in words. A setting this helper does not know
 * shows its own name and "custom value", as does a known one holding a
 * value of the wrong shape. Never JSON.
 */
export function describeRulesetSetting(
  name: string,
  value: unknown
): { label: string; text: string } {
  if (!isRegisteredName(name)) {
    return { label: name, text: CUSTOM_VALUE };
  }
  return {
    label: LABELS[name],
    text: DESCRIBERS[name](value) ?? CUSTOM_VALUE,
  };
}

/**
 * Every registered setting of a ruleset, in the registry's order, as
 * label and sentence, reading stored values over the defaults. A stored
 * setting the registry does not know follows, by name, as a custom value.
 * The page's Settings panel shows this; the builder's summary reuses it.
 */
export function describeRulesetSettings(
  source: RulesetSettingsSource | undefined | null
): RulesetSettingSentence[] {
  const sentences: RulesetSettingSentence[] = RULESET_SETTINGS.map(
    (setting) => ({
      name: setting.name,
      ...describeRulesetSetting(setting.name, settingFor(source, setting.name)),
    })
  );
  const stored = isRecord(source?.settings) ? source.settings : {};
  for (const name of Object.keys(stored)) {
    if (!isRegisteredName(name)) {
      sentences.push({ name, ...describeRulesetSetting(name, stored[name]) });
    }
  }
  return sentences;
}
