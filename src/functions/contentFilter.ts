// The content filter: rule lines decide whether tagged ruleset content
// shows in pickers. One line is `[!]type:path-glob [ns.tag=value & ...]`
// (the format in docs/research/playset-tags.md): `!` excludes, every
// `&` condition must hold, `*` matches within a path segment and `**`
// across segments. Every filter starts with an implicit include-all
// line, so an empty filter shows everything and a filter naming only
// assets leaves oracles alone; a preset's lines come next, then the
// rule lines, and the last matching line wins. A malformed line is
// reported with its line number and ignored, never blocking the rest.
//
// Types are the Datasworn ones: `asset`, `oracle_rollable` for a table
// and `oracle_rollable.row` for a row (a row carries no `type` of its
// own, so it is read from its id). `*` matches any type. Tag namespaces
// are read as Datasworn has them (`_core`, `sundered_isles`,
// `starforged`, ...); `core` is accepted as an alias of `_core`, the
// spelling other playset formats use.
import { isRecord } from "functions/isRecord";
import { includedExpansions, includedRulesets } from "data/rulesets";

export interface ContentFilterTagCondition {
  namespace: string;
  tag: string;
  value: boolean | number | string;
}

export interface ContentFilterRule {
  exclude: boolean;
  type: string;
  path: string;
  conditions: ContentFilterTagCondition[];
  line: number;
  text: string;
}

export interface ContentFilterParseError {
  line: number;
  text: string;
  reason: string;
}

export interface ParsedContentFilter {
  rules: ContentFilterRule[];
  errors: ContentFilterParseError[];
}

export type ContentFilterInput =
  | ParsedContentFilter
  | string
  | readonly string[];

/** An asset, oracle table or oracle row, as Datasworn carries them. */
export interface ContentFilterItem {
  _id?: string;
  id?: string;
  type?: string;
  tags?: Record<string, Record<string, unknown>>;
}

export interface ContentFilterPreset {
  id: string;
  name: string;
  /** The ruleset this preset belongs to, for grouping in the editor. */
  rulesetId: string;
  lines: string[];
}

/**
 * A stored content filter selection: at most one built-in preset id
 * and/or rule lines. Campaigns (#374) and playsets (#375) carry this
 * one shape, so starting a campaign from a playset copies it across.
 */
export interface ContentFilterSelection {
  presetId?: string;
  lines?: string[];
}

/**
 * Reads a stored or supplied selection as the stored shape: a preset
 * id only when a non-empty string, rule lines only when strings, and
 * {} when nothing usable remains, so an empty filter changes nothing.
 */
export function normalizeContentFilterSelection(
  value: unknown,
): ContentFilterSelection {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  const record = value as Record<string, unknown>;
  const lines = Array.isArray(record.lines)
    ? record.lines.filter((line): line is string => typeof line === "string")
    : [];
  const presetId =
    typeof record.presetId === "string" && record.presetId !== ""
      ? record.presetId
      : undefined;
  return {
    ...(presetId ? { presetId } : {}),
    ...(lines.length > 0 ? { lines } : {}),
  };
}

/**
 * What presetsFor reads: a ruleset id on its own, a package config
 * (`{ id, name, ... }`), or a loaded Datasworn package or rules-store
 * object whose tagged content says which presets exist.
 */
export type ContentFilterRulesetSource =
  | string
  | Record<string, unknown>
  | null
  | undefined;

type TagValue = boolean | number | string;

const RULE_HEAD = /^([A-Za-z0-9_.*-]+):(\S+)$/;
const CONDITION_NAME = /^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/;
const NUMBER_VALUE = /^-?\d+(\.\d+)?$/;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * The one quote and escape scanner: the indexes of every `target`
 * character outside any quoted value, and whether the text ends inside
 * an unterminated quote. A backslash escapes only inside a quote, so a
 * quoted value reads to its closing quote whatever it carries.
 */
function scanUnquoted(
  text: string,
  target: string,
  from = 0,
): { indexes: number[]; unterminated: boolean } {
  const indexes: number[] = [];
  let quote: string | null = null;
  let escaped = false;
  for (let index = from; index < text.length; index += 1) {
    const char = text[index];
    if (escaped) {
      escaped = false;
    } else if (char === "\\" && quote !== null) {
      escaped = true;
    } else if (quote !== null && char === quote) {
      quote = null;
    } else if (quote === null && (char === '"' || char === "'")) {
      quote = char;
    } else if (quote === null && char === target) {
      indexes.push(index);
    }
  }
  return { indexes, unterminated: quote !== null };
}

/** Splits `a & b` apart, ignoring `&` inside quoted values. */
function splitConditions(text: string): string[] | null {
  const { indexes, unterminated } = scanUnquoted(text, "&");
  if (unterminated) {
    return null;
  }
  const parts: string[] = [];
  let start = 0;
  for (const index of indexes) {
    parts.push(text.slice(start, index));
    start = index + 1;
  }
  parts.push(text.slice(start));
  return parts;
}

function parseTagValue(
  text: string,
): { value: TagValue } | { reason: string } {
  if (text.startsWith('"') || text.startsWith("'")) {
    const quote = text[0];
    const quoted =
      quote === '"'
        ? /^"((?:\\.|[^"\\])*)"$/
        : /^'((?:\\.|[^'\\])*)'$/;
    const match = quoted.exec(text);
    if (!match) {
      return { reason: `malformed quoted value "${text}"` };
    }
    return { value: match[1].replace(/\\(.)/g, "$1") };
  }
  if (/[\s[\]"']/.test(text)) {
    return { reason: `malformed value "${text}"` };
  }
  if (text === "true") {
    return { value: true };
  }
  if (text === "false") {
    return { value: false };
  }
  if (NUMBER_VALUE.test(text)) {
    return { value: Number(text) };
  }
  return { value: text };
}

function parseCondition(
  text: string,
): { condition: ContentFilterTagCondition } | { reason: string } {
  const equals = text.indexOf("=");
  if (equals < 0) {
    return { reason: `condition "${text}" has no =value` };
  }
  const name = CONDITION_NAME.exec(text.slice(0, equals).trim());
  if (!name) {
    return {
      reason: `condition "${text}" is not of the form ns.tag=value`,
    };
  }
  const valueText = text.slice(equals + 1).trim();
  if (valueText === "") {
    return { reason: `condition "${text}" has no value` };
  }
  const parsed = parseTagValue(valueText);
  if ("reason" in parsed) {
    return parsed;
  }
  return {
    condition: { namespace: name[1], tag: name[2], value: parsed.value },
  };
}

type ParsedLine =
  | { rule: ContentFilterRule }
  | { reason: string };

function parseLine(raw: string, line: number): ParsedLine | null {
  const text = raw.trim();
  if (text === "" || text.startsWith("#")) {
    return null;
  }
  const exclude = text.startsWith("!");
  const body = exclude ? text.slice(1).trim() : text;

  let head = body;
  const conditions: ContentFilterTagCondition[] = [];
  const bracketStart = body.indexOf("[");
  if (bracketStart >= 0) {
    head = body.slice(0, bracketStart).trim();
    const rest = body.slice(bracketStart);
    const { indexes: bracketCloses } = scanUnquoted(rest, "]", 1);
    const close = bracketCloses.length > 0 ? bracketCloses[0] : -1;
    if (close < 0) {
      return { reason: "missing closing ] for the tag conditions" };
    }
    if (rest.slice(close + 1).trim() !== "") {
      return { reason: "unexpected text after the closing ]" };
    }
    const parts = splitConditions(rest.slice(1, close));
    if (parts === null) {
      return { reason: "unterminated quoted value in the tag conditions" };
    }
    for (const part of parts) {
      const condition = part.trim();
      if (condition === "") {
        return { reason: "empty tag condition" };
      }
      const parsed = parseCondition(condition);
      if ("reason" in parsed) {
        return parsed;
      }
      conditions.push(parsed.condition);
    }
  }

  const headMatch = RULE_HEAD.exec(head);
  if (
    !headMatch ||
    headMatch[2].includes("[") ||
    headMatch[2].includes("]")
  ) {
    return { reason: `expected [!]type:path-glob, got "${head}"` };
  }
  return {
    rule: {
      exclude,
      type: headMatch[1],
      path: headMatch[2],
      conditions,
      line,
      text,
    },
  };
}

/**
 * Parses filter lines (or one newline-joined filter text). Blank lines
 * and `#` comments are skipped; every other line that does not fit
 * `[!]type:path-glob [ns.tag=value & ...]` is reported in `errors`
 * with its 1-based line number and ignored.
 */
export function parseFilter(
  lines: string | readonly string[],
): ParsedContentFilter {
  const rawLines =
    typeof lines === "string" ? lines.split(/\r\n|\r|\n/) : [...lines];
  const rules: ContentFilterRule[] = [];
  const errors: ContentFilterParseError[] = [];
  rawLines.forEach((raw, index) => {
    const parsed = parseLine(raw, index + 1);
    if (parsed === null) {
      return;
    }
    if ("reason" in parsed) {
      errors.push({ line: index + 1, text: raw, reason: parsed.reason });
    } else {
      rules.push(parsed.rule);
    }
  });
  return { rules, errors };
}

function segmentMatches(patternSegment: string, pathSegment: string): boolean {
  const pattern = new RegExp(
    `^${patternSegment.split("*").map(escapeRegExp).join("[^/]*")}$`,
  );
  return pattern.test(pathSegment);
}

function pathMatches(pattern: string, path: string): boolean {
  const patternSegments = pattern.split("/");
  const pathSegments = path === "" ? [] : path.split("/");
  function matchesFrom(
    patternIndex: number,
    pathIndex: number,
  ): boolean {
    if (patternIndex === patternSegments.length) {
      return pathIndex === pathSegments.length;
    }
    if (patternSegments[patternIndex] === "**") {
      for (let skip = pathIndex; skip <= pathSegments.length; skip += 1) {
        if (matchesFrom(patternIndex + 1, skip)) {
          return true;
        }
      }
      return false;
    }
    if (pathIndex >= pathSegments.length) {
      return false;
    }
    return (
      segmentMatches(patternSegments[patternIndex], pathSegments[pathIndex]) &&
      matchesFrom(patternIndex + 1, pathIndex + 1)
    );
  }
  return matchesFrom(0, 0);
}

function tagValueEquals(actual: unknown, expected: TagValue): boolean {
  // Rule values are typed (true, 2, "iron lands"), so a quoted "true"
  // does not match the boolean true Datasworn carries.
  return actual === expected;
}

function conditionMatches(
  condition: ContentFilterTagCondition,
  item: ContentFilterItem,
): boolean {
  const namespaces = [condition.namespace];
  if (condition.namespace === "core") {
    namespaces.push("_core");
  } else if (condition.namespace === "_core") {
    namespaces.push("core");
  }
  for (const namespace of namespaces) {
    const actual = item.tags?.[namespace]?.[condition.tag];
    if (actual === undefined) {
      continue;
    }
    if (Array.isArray(actual)) {
      if (actual.some((entry) => tagValueEquals(entry, condition.value))) {
        return true;
      }
    } else if (tagValueEquals(actual, condition.value)) {
      return true;
    }
  }
  return false;
}

function resolveFilter(filter: ContentFilterInput): ParsedContentFilter {
  if (typeof filter === "string") {
    return parseFilter(filter);
  }
  if ("rules" in filter) {
    return filter;
  }
  return parseFilter(filter);
}

/**
 * Whether an asset, oracle table or oracle row shows under a filter:
 * every filter starts implicitly showing everything, then its rules
 * apply in order and the last matching line wins (`!` excludes).
 */
export function isShown(
  filter: ContentFilterInput,
  item: ContentFilterItem,
): boolean {
  const parsed = resolveFilter(filter);
  const id = item._id ?? item.id ?? "";
  const colon = id.indexOf(":");
  const type = item.type ?? (colon > 0 ? id.slice(0, colon) : "");
  const path = colon >= 0 ? id.slice(colon + 1) : id;

  let shown = true;
  for (const rule of parsed.rules) {
    if (rule.type !== "*" && rule.type !== type) {
      continue;
    }
    if (!pathMatches(rule.path, path)) {
      continue;
    }
    if (!rule.conditions.every((c) => conditionMatches(c, item))) {
      continue;
    }
    shown = !rule.exclude;
  }
  return shown;
}

/** Lines hiding one content mode, in both tag namespaces it uses. */
function modePresetLines(tag: string): string[] {
  const lines: string[] = [];
  for (const type of ["asset", "oracle_rollable", "oracle_rollable.row"]) {
    for (const namespace of ["_core", "sundered_isles"]) {
      lines.push(`!${type}:** [${namespace}.${tag}=true]`);
    }
  }
  return lines;
}

const BUILT_IN_PRESETS: ContentFilterPreset[] = [
  {
    id: "recommended-for-sundered-isles",
    name: "Recommended for Sundered Isles",
    rulesetId: "sundered_isles",
    lines: [
      "!asset:starforged/**",
      "!asset:giveaways_starforged/**",
      "asset:starforged/** [sundered_isles.recommended=true]",
      "asset:giveaways_starforged/** [sundered_isles.recommended=true]",
    ],
  },
  {
    id: "no-supernatural",
    name: "No supernatural",
    rulesetId: "starforged",
    lines: modePresetLines("supernatural"),
  },
  {
    id: "no-technological",
    name: "No technological",
    rulesetId: "starforged",
    lines: modePresetLines("technological"),
  },
];

/**
 * The presets a Starforged-family package id carries, for when only
 * the id is at hand. This table is the tag inventory of the installed
 * Datasworn packages in docs/research/playset-tags.md (starforged and
 * sundered_isles carry _core.supernatural/_core.technological and the
 * recommended tags; giveaways_starforged carries supernatural and
 * recommended; the classic family carries none) — an id names that
 * exact package, so its tags are known without loading it. Whenever
 * content is supplied it is scanned instead and decides on its own.
 */
const PRESETS_BY_PACKAGE_ID: Record<string, readonly string[]> = {
  starforged: [
    "recommended-for-sundered-isles",
    "no-supernatural",
    "no-technological",
  ],
  sundered_isles: [
    "recommended-for-sundered-isles",
    "no-supernatural",
    "no-technological",
  ],
  giveaways_starforged: ["recommended-for-sundered-isles", "no-supernatural"],
};

const CONTENT_KEYS = [
  "assets",
  "oracles",
  "moves",
  "assetMaps",
  "oracleMaps",
  "contents",
] as const;

function normalizeNamespace(namespace: string): string {
  return namespace === "core" ? "_core" : namespace;
}

/**
 * Collects the `ns.tag` pairs some content carries as true, anywhere
 * in the object, so a package's collections or a store's maps both
 * count. A package's own `rules.tags` declarations are not content and
 * never count, at any depth: an expansion package merged under a
 * synthetic key sits nested, and its declarations must not count either.
 */
function collectMarkedTags(node: unknown, found: Set<string>): void {
  if (Array.isArray(node)) {
    for (const entry of node) {
      collectMarkedTags(entry, found);
    }
    return;
  }
  if (!isRecord(node)) {
    return;
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "rules") {
      continue;
    }
    if (key === "tags" && isRecord(value)) {
      for (const [namespace, inner] of Object.entries(value)) {
        if (!isRecord(inner)) {
          continue;
        }
        for (const [tag, tagValue] of Object.entries(inner)) {
          const marked =
            tagValue === true ||
            (Array.isArray(tagValue) && tagValue.includes(true));
          if (marked) {
            found.add(`${normalizeNamespace(namespace)}.${tag}`);
          }
        }
      }
    } else {
      collectMarkedTags(value, found);
    }
  }
}

function presetsByIds(ids: readonly string[]): ContentFilterPreset[] {
  return BUILT_IN_PRESETS.filter((preset) => ids.includes(preset.id)).map(
    (preset) => ({ ...preset, lines: [...preset.lines] }),
  );
}

/**
 * The built-in presets a ruleset offers. A ruleset without the tags
 * the presets rest on offers none: content supplied with the ruleset
 * is scanned for marked tags (both the `_core` and family namespaces),
 * and a bare id falls back to what the known Starforged-family
 * packages carry.
 */
export function presetsFor(
  ruleset: ContentFilterRulesetSource,
): ContentFilterPreset[] {
  if (typeof ruleset === "string") {
    return presetsByIds(PRESETS_BY_PACKAGE_ID[ruleset.replace(/-/g, "_")] ?? []);
  }
  if (!isRecord(ruleset)) {
    return [];
  }
  const id =
    typeof ruleset._id === "string"
      ? ruleset._id
      : typeof ruleset.id === "string"
        ? ruleset.id
        : undefined;
  const hasContent = CONTENT_KEYS.some((key) => key in ruleset);
  if (!hasContent) {
    return presetsByIds(
      id ? (PRESETS_BY_PACKAGE_ID[id.replace(/-/g, "_")] ?? []) : [],
    );
  }

  const found = new Set<string>();
  collectMarkedTags(ruleset, found);
  const offered: string[] = [];
  if (found.has("sundered_isles.recommended")) {
    offered.push("recommended-for-sundered-isles");
  }
  if (
    found.has("_core.supernatural") ||
    found.has("sundered_isles.supernatural")
  ) {
    offered.push("no-supernatural");
  }
  if (
    found.has("_core.technological") ||
    found.has("sundered_isles.technological")
  ) {
    offered.push("no-technological");
  }
  return presetsByIds(offered);
}

/**
 * Every built-in preset, asked of every built-in ruleset and
 * expansion through presetsFor (#361), grouped by the ruleset each
 * preset belongs to, with the name that ruleset goes by for its
 * group heading. A preset offered by several package ids is listed
 * once, under its own ruleset.
 */
export function builtInPresetCatalogue(): {
  groups: Array<[string, ContentFilterPreset[]]>;
  names: Map<string, string>;
} {
  const configs = [
    ...Object.values(includedRulesets),
    ...Object.values(includedExpansions).flatMap((group) =>
      Object.values(group),
    ),
  ];
  const names = new Map(configs.map((config) => [config.id, config.name]));
  const groups = new Map<string, ContentFilterPreset[]>();
  const seen = new Set<string>();
  for (const config of configs) {
    for (const preset of presetsFor(config.id)) {
      if (seen.has(preset.id)) {
        continue;
      }
      seen.add(preset.id);
      const group = groups.get(preset.rulesetId) ?? [];
      group.push(preset);
      groups.set(preset.rulesetId, group);
    }
  }
  return { groups: [...groups.entries()], names };
}
