/**
 * The playset summary the builder sends the model in place of the
 * playset's items (tickets #378 and #393): the playset's location,
 * NPC and lore names, random table names and chapter and scene
 * titles only — never a note's or GM detail's text, which stays with the
 * documents the creator ticks and the items themselves. A name
 * that is blank in the stored row contributes no line.
 */

/** One chapter in story order, with its scenes' titles in story order. */
export interface BuilderPlaysetChapter {
  title: string;
  scenes: readonly string[];
}

/** One playset's item names, as the summary lists them (#378, #393). */
export interface BuilderPlaysetItemNames {
  locations: readonly string[];
  npcs: readonly string[];
  lore: readonly string[];
  randomTables: readonly string[];
  chapters: readonly BuilderPlaysetChapter[];
  /** Images uploaded to the playset's builder folder, by file name (#383). */
  uploadedImages: readonly string[];
}

/** The trimmed non-blank names one summary section lists. */
function namedLines(names: readonly string[]): string[] {
  const lines = names
    .map((name) => (typeof name === "string" ? name.trim() : ""))
    .filter((name) => name.length > 0)
    .map((name) => `- ${name}`);
  return lines.length > 0 ? lines : ["- none yet"];
}

/** The trimmed non-blank titles one chapter lists under its own line. */
function chapterLines(chapters: readonly BuilderPlaysetChapter[]): string[] {
  const lines: string[] = [];
  for (const chapter of chapters) {
    const title =
      typeof chapter.title === "string" ? chapter.title.trim() : "";
    const scenes = chapter.scenes
      .map((name) => (typeof name === "string" ? name.trim() : ""))
      .filter((name) => name.length > 0);
    if (!title && scenes.length === 0) continue;
    if (title) lines.push(`- ${title}`);
    if (scenes.length > 0) {
      for (const scene of scenes) {
        lines.push(title ? `  - ${scene}` : `- ${scene}`);
      }
    } else if (title) {
      lines.push("  - none yet");
    }
  }
  return lines.length > 0 ? lines : ["- none yet"];
}

/**
 * Builds the summary text sent to the model for a playset target: the
 * playset's name and id, then its location, NPC and lore names, its
 * random table names and its chapters with their scenes' titles in
 * story order. Nothing else from the playset or its items travels.
 */
export function buildPlaysetSummary(
  playset: { id: string; name: string },
  items: BuilderPlaysetItemNames,
): string {
  return [
    `Playset summary for "${playset.name}" (${playset.id}): ` +
      `location, NPC and lore names, random table names, chapter ` +
      `and scene titles in story order and uploaded image file names. ` +
      `Notes and GM details are not included.`,
    "",
    "Locations:",
    ...namedLines(items.locations),
    "",
    "NPCs:",
    ...namedLines(items.npcs),
    "",
    "Lore:",
    ...namedLines(items.lore),
    "",
    "Random tables:",
    ...namedLines(items.randomTables),
    "",
    "Chapters:",
    ...chapterLines(items.chapters),
    "",
    "Uploaded images:",
    ...namedLines(items.uploadedImages),
  ].join("\n");
}

/**
 * The ruleset summary the builder sends the model in place of the full
 * ruleset content (decision #309, ticket #316): names and ids per
 * collection, and every registered setting with its value and
 * description. Body text (move text, oracle rows, descriptions) never
 * travels — only a name/title/label and its `_id` (or dictionary key)
 * per object, so a creator-supplied ruleset cannot smuggle its full
 * JSON (or anyone else's text) into the model request by being large.
 *
 * Setting definitions are read from the shared module (#311), the same
 * registry the browser uses. A setting's value is its stored value when
 * the ruleset row carries one, else its definition's default — a
 * function default (progress tracks follow the source package) is
 * resolved against the ruleset's own content and `copied_from`, as the
 * browser accessor resolves it. Normalizing a stored value (merging a
 * partial momentum burn, say) stays browser-side (#311), so the summary
 * shows the stored value as stored.
 *
 * Also here: trimming the conversation history to the chosen model's
 * context-token limit, oldest first (decision #328).
 */
import {
  RULESET_SETTINGS,
  type RulesetSettingDefinition,
} from "../shared/rulesetChanges.ts";
import { approximateTokensForChars } from "./protocol.ts";

/** One stored conversation turn, as sent to the model. */
export interface ChatHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

/**
 * Drops the oldest turns first until the reserved text (the prompts,
 * the summary and the new message, in approximate tokens) plus the
 * kept history fits the model's context-token limit (decision #328).
 * A reserved text that alone fills the limit keeps no history; the
 * caller still sends it, and the upstream answers or refuses.
 */
export function trimHistoryToContextLimit(
  history: readonly ChatHistoryMessage[],
  contextTokens: number,
  reservedTokens: number,
): ChatHistoryMessage[] {
  const kept = [...history];
  let tokens =
    reservedTokens +
    kept.reduce(
      (sum, turn) => sum + approximateTokensForChars(turn.content.length),
      0,
    );
  if (!Number.isFinite(contextTokens) || contextTokens <= 0) return kept;
  while (kept.length > 0 && tokens > contextTokens) {
    const dropped = kept.shift() as ChatHistoryMessage;
    tokens -= approximateTokensForChars(dropped.content.length);
  }
  return kept;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The name a summary line shows: name, then title, then label, then the key. */
function displayName(entry: Record<string, unknown>, key: string): string {
  for (const field of ["name", "title", "label"]) {
    const value = entry[field];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return key;
}

/** The id a summary line shows: the object's `_id`, or its dictionary key. */
function displayId(entry: Record<string, unknown>, key: string): string {
  return typeof entry._id === "string" && entry._id ? entry._id : key;
}

function describeNode(
  lines: string[],
  key: string,
  node: Record<string, unknown>,
  depth: number,
): void {
  const indent = "  ".repeat(depth);
  lines.push(`${indent}- ${displayName(node, key)} (${displayId(node, key)})`);
  if (isRecord(node.contents)) {
    for (const [contentKey, content] of Object.entries(node.contents)) {
      if (!isRecord(content)) continue;
      lines.push(
        `${indent}  - ${displayName(content, contentKey)} (${displayId(content, contentKey)})`,
      );
    }
  }
  if (isRecord(node.collections)) {
    for (const [childKey, child] of Object.entries(node.collections)) {
      if (isRecord(child)) describeNode(lines, childKey, child, depth + 1);
    }
  }
}

/**
 * The lines for one collection dictionary, or none when it holds no
 * object entries (a scalar dictionary such as a mechanics block is not
 * a collection and contributes nothing).
 */
function describeSection(section: unknown): string[] {
  if (!isRecord(section)) return [];
  const lines: string[] = [];
  for (const [key, entry] of Object.entries(section)) {
    if (isRecord(entry)) describeNode(lines, key, entry, 0);
  }
  return lines;
}

/** Readable headings for the rules sub-dictionaries; other keys title-case. */
const RULES_SECTION_HEADINGS: Record<string, string> = {
  stats: "Stats",
  condition_meters: "Condition meters",
};

function rulesHeading(key: string): string {
  return (
    RULES_SECTION_HEADINGS[key] ??
    key
      .split("_")
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(" ")
  );
}

type SettingDefaultSource = {
  id?: string;
  package?: { _id: string } | null;
};

/** Resolves a setting's default against this ruleset, as the browser accessor does. */
function resolveDefault(
  definition: RulesetSettingDefinition,
  ruleset: BuilderRulesetForSummary,
): unknown {
  if (typeof definition.default !== "function") return definition.default;
  const content = isRecord(ruleset.content) ? ruleset.content : null;
  const packageId =
    content && typeof content._id === "string" && content._id
      ? content._id
      : null;
  const fallbackId =
    typeof ruleset.copiedFrom === "string" && ruleset.copiedFrom
      ? ruleset.copiedFrom
      : ruleset.id;
  const source: SettingDefaultSource = {
    id: fallbackId,
    package: packageId ? { _id: packageId } : null,
  };
  return (definition.default as (source: SettingDefaultSource) => unknown)(
    source,
  );
}

function formatValue(value: unknown): string {
  try {
    return JSON.stringify(value) ?? "null";
  } catch {
    return "null";
  }
}

/** The ruleset row pieces the summary reads (validated by `security.ts`). */
export interface BuilderRulesetForSummary {
  id: string;
  name: string;
  content: unknown;
  settings: unknown;
  copiedFrom: unknown;
}

/**
 * Builds the summary text sent to the model: the ruleset's name and id,
 * every registered setting with its description and value, then each
 * collection's object names and ids (nested collections included).
 * Nothing else from the content travels.
 */
export function buildRulesetSummary(ruleset: BuilderRulesetForSummary): string {
  const lines: string[] = [
    `Ruleset summary for "${ruleset.name}" (${ruleset.id}): ` +
      `collection names and ids, and every registered setting. ` +
      `The full ruleset content is not included.`,
    "",
    "Settings:",
  ];

  const stored = isRecord(ruleset.settings) ? ruleset.settings : {};
  for (const definition of RULESET_SETTINGS) {
    const value = Object.prototype.hasOwnProperty.call(stored, definition.name)
      ? stored[definition.name]
      : resolveDefault(definition, ruleset);
    lines.push(
      `- ${definition.name} (${definition.type}): ${definition.description} ` +
        `Value: ${formatValue(value)}`,
    );
  }

  const content = isRecord(ruleset.content) ? ruleset.content : {};
  const collectionLines: string[] = [];
  const pushSection = (heading: string, section: unknown): void => {
    const described = describeSection(section);
    if (described.length > 0) {
      collectionLines.push(heading + ":", ...described);
    }
  };

  pushSection("Moves", content.moves);
  pushSection("Oracles", content.oracles);
  pushSection("Assets", content.assets);

  if (isRecord(content.rules)) {
    // Stats and condition meters first (the kinds a change can target),
    // then any other rules dictionary in content order.
    const preferred = ["stats", "condition_meters"];
    for (const key of preferred) {
      pushSection(rulesHeading(key), content.rules[key]);
    }
    for (const [key, section] of Object.entries(content.rules)) {
      if (!preferred.includes(key)) pushSection(rulesHeading(key), section);
    }
  }

  // Any other top-level collection (truths and the like in other
  // packages): still names and ids only, and only when it holds objects.
  const handled = new Set(["moves", "oracles", "assets", "rules"]);
  for (const [key, section] of Object.entries(content)) {
    if (handled.has(key)) continue;
    pushSection(rulesHeading(key), section);
  }

  if (collectionLines.length > 0) {
    lines.push("", "Collections:", ...collectionLines);
  }
  return lines.join("\n");
}
