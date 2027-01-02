/**
 * Ruleset changes as pure functions (tickets #310 and #311, spec #248):
 * applying a builder proposal to a Datasworn ruleset package and the
 * settings beside it — adding, editing or removing a move, an oracle
 * table, an asset, a stat or a condition meter, or changing a ruleset
 * setting — without touching the inputs, plus the inverse change that
 * undoes an applied one and `undoChange`, which applies that inverse
 * to the ruleset as it stands, refusing when the object has changed
 * since the recorded change left it (#322).
 *
 * One shared source for the browser and the functions server, which is why
 * this file pulls in nothing outside itself: the server runs with
 * web-standard APIs only and no npm packages, so the module uses nothing
 * but the language (as the GM assistant's protocol module does). The
 * Datasworn schema check is therefore the caller's to supply: the browser
 * passes its Ajv validator, the server passes a structural check. Either
 * way it is a validator over the result content, returning "" when the
 * content passes and otherwise its first problem, which `applyChange`
 * refuses with verbatim.
 *
 * A change names its kind and operation. For a move, an oracle table or an
 * asset, the target is the object's Datasworn `_id`, its parent is the
 * `_id` of the category or collection holding it (nested categories and
 * collections are searched), and an add or edit carries the full
 * replacement object, whose `_id` must be the target; an add inserts it
 * into the parent's contents dictionary under the last segment of its
 * `_id`, as Datasworn dictionaries are keyed. A stat or a condition meter
 * ("meter", decision #328) has no `_id` or parent: it lives in the
 * content's rules section (`rules.stats` / `rules.condition_meters`),
 * the target is its dictionary key there, and an add or edit carries the
 * full replacement rule. A setting lives beside the content, not in it:
 * the target is the setting's name and an add or edit carries its new
 * `value`, checked against the settings definitions below (the name must
 * exist and the value must have the setting's type). Nothing here throws:
 * a malformed change or content, a missing parent or target, a duplicate
 * add, an unknown setting or a wrongly typed value, and a validator
 * problem are all refusals naming the problem, because the server side
 * applies changes built from a model's tool-call arguments, which are
 * never trusted.
 */

export type RulesetContent = Record<string, unknown>;

/** The stored values of a ruleset's settings, keyed by setting name. */
export type RulesetSettings = Record<string, unknown>;

/** What `applyChange` applies a change to: the content and its settings. */
export interface RulesetChangeInput {
  content: RulesetContent;
  settings?: RulesetSettings | null;
}

/** One Datasworn object (a move, an oracle table, an asset, a stat rule or a condition meter rule). */
export type RulesetChangeObject = Record<string, unknown>;

export type RulesetChangeKind =
  | "move"
  | "oracle-table"
  | "asset"
  | "stat"
  | "meter"
  | "setting";

export type RulesetChangeOperation = "add" | "edit" | "remove";

export interface RulesetChange {
  kind: RulesetChangeKind;
  operation: RulesetChangeOperation;
  /**
   * What the change targets: the Datasworn `_id` of a move, oracle table
   * or asset; the dictionary key of a stat or condition meter in the rules
   * section; or the name of a setting.
   */
  targetId: string;
  /**
   * The `_id` of the category or collection containing the target. Only
   * moves, oracle tables and assets have one.
   */
  parentId?: string;
  /** The full new object, for an add or edit of every kind but a setting. */
  object?: RulesetChangeObject;
  /** The new value, for an add or edit of a setting. */
  value?: unknown;
  /**
   * Position in the target dictionary (#322): on an add, the entry is
   * inserted there instead of at the end (clamped to the end). A
   * recorded remove change carries the position its object occupied,
   * so the inverse add restores it at its original position
   * (decision #328); `recordedChange` puts it there when a change is
   * recorded. Edits keep their entry's position and ignore it.
   */
  index?: number;
}

/**
 * Checks a whole ruleset package, as the browser's Datasworn validator and
 * the server's structural check both do: "" when the content passes,
 * otherwise the first problem found.
 */
export type RulesetContentValidator = (content: RulesetContent) => string;

export type ApplyChangeResult =
  | {
      content: RulesetContent;
      settings: RulesetSettings;
      /**
       * What the change replaced: the object (or rules-section entry)
       * before it, a setting's previous value, or null when there was
       * none stored.
       */
      before: unknown;
      /** The object (or setting value) after the change, or null when it no longer exists. */
      after: unknown;
      /**
       * The entry's position in its dictionary before the change, or
       * null for an add (nothing stood there). A recorded remove
       * carries it as its `index`, so undoing the remove restores the
       * object at its original position (#322, decision #328).
       */
      beforeIndex: number | null;
    }
  | { refused: string };

export type RulesetSettingType =
  | "number"
  | "boolean"
  | "string"
  | "array"
  | "object";

/**
 * One named ruleset setting, as the server reads it: its name, the type a
 * value for it must have, what it does, and its default. The default is a
 * value, or a function of the ruleset it belongs to for a setting whose
 * default follows the ruleset's content. How a stored value is read back
 * (normalizing partial or malformed values) stays with the browser-side
 * registry in `src/`, which re-exports these definitions and adds its
 * normalizers; this module checks a proposed value's type only.
 */
export type RulesetSettingName =
  | "actionTotalCap"
  | "momentumBurn"
  | "progressTracks"
  | "oracleThresholds"
  | "journeyPrompt"
  | "retiredAssets"
  | "advancement";

export interface RulesetSettingDefinition {
  name: RulesetSettingName;
  type: RulesetSettingType;
  description: string;
  default: unknown;
}

interface RulesetSettingDefaultSource {
  id?: string;
  package?: { _id: string } | null;
}

const ironswornProgressTracks = ["Combat", "Vow", "Journey"];
const starforgedProgressTracks = [
  "Combat",
  "Vow",
  "Expedition",
  "Connection",
  "Scene Challenge",
];

/**
 * The shipped progress tracks follow the package a ruleset was made from,
 * as the browser-side registry has always read them.
 */
function shippedProgressTracks(source: RulesetSettingDefaultSource): string[] {
  const packageId = source.package?._id ?? source.id;
  return [
    ...(packageId === "starforged"
      ? starforgedProgressTracks
      : ironswornProgressTracks),
  ];
}

/** Every registered ruleset setting (#274, moved here by #311). */
export const RULESET_SETTINGS: readonly RulesetSettingDefinition[] = [
  {
    name: "actionTotalCap",
    type: "number",
    description: "Cap on an action roll's total.",
    default: 10,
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
  },
  {
    name: "progressTracks",
    type: "array",
    description: "Labels of the progress tracks a character starts with.",
    default: shippedProgressTracks,
  },
  {
    name: "oracleThresholds",
    type: "object",
    description:
      "Ask-the-oracle odds overridden to Datasworn oracle table ids, merged over the shipped ids.",
    default: {},
  },
  {
    name: "journeyPrompt",
    type: "object",
    description:
      "Every N hexes the party token travels, prompt the party to roll this move. Off until a ruleset sets both.",
    default: null,
  },
  {
    name: "retiredAssets",
    type: "array",
    description:
      "Datasworn ids of assets the ruleset's creator removed while someone held them: kept for their holders, offered by no picker.",
    default: [],
  },
  {
    name: "advancement",
    type: "array",
    description:
      "Advancement paths (#1389): each names an asset, the assets it advances from (at least count of them fully upgraded, default 1) and the experience it costs. Checked at import and by the ruleset check tool.",
    default: [],
  },
];

const KIND_SECTIONS: Record<
  "move" | "oracle-table" | "asset",
  { section: string; parentNoun: string; objectNoun: string }
> = {
  move: { section: "moves", parentNoun: "move category", objectNoun: "move" },
  "oracle-table": {
    section: "oracles",
    parentNoun: "oracle collection",
    objectNoun: "oracle table",
  },
  asset: { section: "assets", parentNoun: "asset collection", objectNoun: "asset" },
};

/** Where a stat or a condition meter lives: a dictionary in the rules section. */
const RULES_KIND_SECTIONS: Record<
  "stat" | "meter",
  { section: string; objectNoun: string }
> = {
  stat: { section: "stats", objectNoun: "stat" },
  meter: { section: "condition_meters", objectNoun: "condition meter" },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

/**
 * Defines a property instead of assigning it, so a key like `__proto__`
 * in model-supplied data stays a plain dictionary entry instead of
 * becoming the record's prototype. Used for every copy and insertion.
 */
function setOwn(
  record: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  Object.defineProperty(record, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** Deep-copies JSON-shaped data (ruleset content and change objects are stored as JSON). */
function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(cloneValue);
  if (isRecord(value)) {
    const copy: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      setOwn(copy, key, cloneValue(entry));
    }
    return copy;
  }
  return value;
}

function cloneRecord(record: Record<string, unknown>): RulesetChangeObject {
  return cloneValue(record) as RulesetChangeObject;
}

/** An entry's position in a dictionary's key order, or -1 when absent. */
function indexOfKey(
  record: Record<string, unknown>,
  key: string,
): number {
  return Object.keys(record).indexOf(key);
}

/**
 * Inserts an entry into a dictionary at `index` (clamped to the end;
 * at the end itself when no index is given), keeping every other
 * entry's order. Rebuilding the dictionary is how a position is set:
 * assigning a new key always appends it.
 */
function insertEntry(
  record: Record<string, unknown>,
  key: string,
  value: unknown,
  index: number | undefined,
): void {
  if (index === undefined) {
    setOwn(record, key, value);
    return;
  }
  const entries: Array<[string, unknown]> = Object.entries(record);
  entries.splice(Math.min(index, entries.length), 0, [key, value]);
  for (const existing of Object.keys(record)) {
    delete record[existing];
  }
  for (const [entryKey, entryValue] of entries) {
    setOwn(record, entryKey, entryValue);
  }
}

/** Whether two JSON-shaped values are equal (object key order aside). */
function jsonEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((entry, position) => jsonEqual(entry, b[position]))
    );
  }
  if (isRecord(a) && isRecord(b)) {
    const aKeys = Object.keys(a);
    return (
      aKeys.length === Object.keys(b).length &&
      aKeys.every(
        (key) => Object.prototype.hasOwnProperty.call(b, key) && jsonEqual(a[key], b[key]),
      )
    );
  }
  return false;
}

/** Whether a value is usable as a recorded change's dictionary position. */
function validIndex(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0
  );
}

/** The problem with a change itself, or null when it is well formed. */
function changeProblem(change: RulesetChange): string | null {
  const raw: unknown = change;
  if (!isRecord(raw)) return "change must be an object";
  if (
    raw.kind !== "move" &&
    raw.kind !== "oracle-table" &&
    raw.kind !== "asset" &&
    raw.kind !== "stat" &&
    raw.kind !== "meter" &&
    raw.kind !== "setting"
  ) {
    return `unknown change kind ${String(raw.kind)}`;
  }
  if (
    raw.operation !== "add" &&
    raw.operation !== "edit" &&
    raw.operation !== "remove"
  ) {
    return `unknown change operation ${String(raw.operation)}`;
  }
  if (!isNonEmptyString(raw.targetId)) {
    return "change targetId must be a non-empty string";
  }
  if (
    raw.index !== undefined &&
    (typeof raw.index !== "number" ||
      !Number.isInteger(raw.index) ||
      raw.index < 0)
  ) {
    return "change index must be a non-negative integer";
  }
  if (raw.kind === "setting") {
    if (raw.operation === "remove") return null;
    if (!Object.prototype.hasOwnProperty.call(raw, "value")) {
      return `change value is required to ${raw.operation} a setting`;
    }
    return null;
  }
  if (raw.kind === "stat" || raw.kind === "meter") {
    if (raw.operation === "remove") return null;
    if (!isRecord(raw.object)) {
      return `change object is required to ${raw.operation} a ${RULES_KIND_SECTIONS[raw.kind].objectNoun}`;
    }
    return null;
  }
  if (!isNonEmptyString(raw.parentId)) {
    return "change parentId must be a non-empty string";
  }
  if (raw.operation === "remove") return null;
  if (!isRecord(raw.object)) {
    return `change object is required to ${raw.operation} a ${KIND_SECTIONS[raw.kind].objectNoun}`;
  }
  if (!isNonEmptyString(raw.object._id)) {
    return "change object must have an _id";
  }
  if (raw.object._id !== raw.targetId) {
    return `change target ${raw.targetId} does not match the object _id ${raw.object._id}`;
  }
  return null;
}

/**
 * The category or collection with this `_id` anywhere in a section's
 * dictionary, searching nested collections. Section values are collection
 * nodes whose own `collections` dictionary holds the next level down.
 */
function findCollection(
  section: unknown,
  parentId: string,
): Record<string, unknown> | undefined {
  if (!isRecord(section)) return undefined;
  for (const node of Object.values(section)) {
    if (!isRecord(node)) continue;
    if (node._id === parentId) return node;
    const nested = findCollection(node.collections, parentId);
    if (nested) return nested;
  }
  return undefined;
}

function findEntry(
  contents: Record<string, unknown>,
  targetId: string,
): { key: string; value: RulesetChangeObject } | undefined {
  for (const [key, value] of Object.entries(contents)) {
    if (isRecord(value) && value._id === targetId) {
      return { key, value };
    }
  }
  return undefined;
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

/** Whether a value has the type a setting's definition asks for. */
function valueHasSettingType(
  definition: RulesetSettingDefinition,
  value: unknown,
): boolean {
  switch (definition.type) {
    case "number":
      return typeof value === "number";
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string";
    case "array":
      return Array.isArray(value);
    case "object":
      return isRecord(value);
  }
}

/**
 * Runs the caller's validator over the changed content and shapes the
 * result: the new content and settings with what was there before and
 * what is there now, or the validator's first problem as a refusal.
 */
function finishChange(
  content: RulesetContent,
  settings: RulesetSettings,
  before: unknown,
  after: unknown,
  validate: RulesetContentValidator,
  beforeIndex: number | null,
): ApplyChangeResult {
  let validationProblem: string;
  try {
    validationProblem = validate(content);
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error) };
  }
  if (typeof validationProblem !== "string") {
    return { refused: "content validator must return a string problem" };
  }
  if (validationProblem) return { refused: validationProblem };

  return { content, settings, before, after, beforeIndex };
}

/**
 * Applies one change to ruleset content and settings. Returns the new
 * content and settings with what the change replaced before it and put
 * there after it (null where there was nothing stored), or a refusal
 * naming the problem — including the validator's first problem when the
 * changed content fails its check. The inputs and the change's object or
 * value are never mutated, and the returned content, settings, `before`
 * and `after` share no objects with either.
 */
export function applyChange(
  input: RulesetChangeInput,
  change: RulesetChange,
  validate: RulesetContentValidator,
): ApplyChangeResult {
  if (!isRecord(input)) {
    return { refused: "ruleset change input must be an object" };
  }
  if (!isRecord(input.content)) {
    return { refused: "ruleset content must be an object" };
  }
  if (typeof validate !== "function") {
    return { refused: "a content validator is required" };
  }
  const problem = changeProblem(change);
  if (problem) return { refused: problem };
  if (
    input.settings !== undefined &&
    input.settings !== null &&
    !isRecord(input.settings)
  ) {
    return { refused: "ruleset settings must be an object" };
  }

  const next = cloneRecord(input.content);
  const nextSettings = cloneRecord(input.settings ?? {});

  if (change.kind === "setting") {
    return applySettingChange(next, nextSettings, change, validate);
  }
  if (change.kind === "stat" || change.kind === "meter") {
    return applyRulesEntryChange(next, nextSettings, change, validate);
  }

  const parentId = change.parentId as string;
  const { section, parentNoun, objectNoun } = KIND_SECTIONS[change.kind];
  const parent = findCollection(next[section], parentId);
  if (!parent) {
    return { refused: `${parentNoun} ${parentId} was not found` };
  }
  if (parent.contents !== undefined && !isRecord(parent.contents)) {
    return {
      refused: `${parentNoun} ${parentId} has no contents object`,
    };
  }
  const contents: Record<string, unknown> = isRecord(parent.contents)
    ? parent.contents
    : (parent.contents = {});

  let before: unknown = null;
  let after: unknown = null;
  let beforeIndex: number | null = null;

  if (change.operation === "add") {
    const object = change.object as RulesetChangeObject;
    if (findEntry(contents, change.targetId)) {
      return {
        refused: `${objectNoun} ${change.targetId} already exists in ${parentNoun} ${parentId}`,
      };
    }
    const key = String(object._id).split("/").pop();
    if (!key) {
      return { refused: `${objectNoun} ${change.targetId} has no dictionary key` };
    }
    if (hasOwn(contents, key)) {
      return {
        refused: `${objectNoun} ${change.targetId} already exists in ${parentNoun} ${parentId}`,
      };
    }
    insertEntry(contents, key, cloneRecord(object), change.index);
    after = cloneRecord(object);
  } else {
    const entry = findEntry(contents, change.targetId);
    if (!entry) {
      return {
        refused: `${objectNoun} ${change.targetId} was not found in ${parentNoun} ${parentId}`,
      };
    }
    before = cloneRecord(entry.value);
    beforeIndex = indexOfKey(contents, entry.key);
    if (change.operation === "edit") {
      const object = change.object as RulesetChangeObject;
      setOwn(contents, entry.key, cloneRecord(object));
      after = cloneRecord(object);
    } else {
      delete contents[entry.key];
    }
  }

  return finishChange(next, nextSettings, before, after, validate, beforeIndex);
}

/**
 * Adds, edits or removes a stat or condition meter in the content's rules
 * section, keyed by the change's target. The counterpart of the
 * collection path above, minus the parent: the rules dictionary is the
 * one place these entries can live.
 */
function applyRulesEntryChange(
  next: RulesetContent,
  nextSettings: RulesetSettings,
  change: RulesetChange,
  validate: RulesetContentValidator,
): ApplyChangeResult {
  const { section, objectNoun } = RULES_KIND_SECTIONS[
    change.kind as "stat" | "meter"
  ];
  if (!isRecord(next.rules)) {
    return { refused: "ruleset content has no rules section" };
  }
  const rules = next.rules;
  const sectionValue = rules[section];
  if (sectionValue !== undefined && !isRecord(sectionValue)) {
    return { refused: `rules section has no ${section} object` };
  }
  const entries: Record<string, unknown> = isRecord(sectionValue)
    ? sectionValue
    : (rules[section] = {});

  let before: unknown = null;
  let after: unknown = null;
  let beforeIndex: number | null = null;

  if (change.operation === "add") {
    if (hasOwn(entries, change.targetId)) {
      return {
        refused: `${objectNoun} ${change.targetId} already exists in the rules section`,
      };
    }
    const object = change.object as RulesetChangeObject;
    insertEntry(entries, change.targetId, cloneRecord(object), change.index);
    after = cloneRecord(object);
  } else {
    if (!hasOwn(entries, change.targetId)) {
      return {
        refused: `${objectNoun} ${change.targetId} was not found in the rules section`,
      };
    }
    before = cloneValue(entries[change.targetId]);
    beforeIndex = indexOfKey(entries, change.targetId);
    if (change.operation === "edit") {
      const object = change.object as RulesetChangeObject;
      setOwn(entries, change.targetId, cloneRecord(object));
      after = cloneRecord(object);
    } else {
      delete entries[change.targetId];
    }
  }

  return finishChange(next, nextSettings, before, after, validate, beforeIndex);
}

/**
 * Adds, edits or removes one stored setting value beside the content,
 * checked against the settings definitions: the name must be registered
 * and a new value must have the setting's type. An add needs no stored
 * value yet (its before is the absence the inverse remove restores); an
 * edit or remove needs a stored value to replace or drop.
 */
function applySettingChange(
  next: RulesetContent,
  nextSettings: RulesetSettings,
  change: RulesetChange,
  validate: RulesetContentValidator,
): ApplyChangeResult {
  const definition = RULESET_SETTINGS.find(
    (setting) => setting.name === change.targetId,
  );
  if (!definition) {
    return { refused: `unknown ruleset setting ${change.targetId}` };
  }

  let before: unknown = null;
  let after: unknown = null;
  const present = hasOwn(nextSettings, change.targetId);
  const beforeIndex = present
    ? indexOfKey(nextSettings, change.targetId)
    : null;

  if (change.operation === "remove") {
    if (!present) {
      return { refused: `ruleset setting ${change.targetId} was not found` };
    }
    before = cloneValue(nextSettings[change.targetId]);
    delete nextSettings[change.targetId];
    return finishChange(next, nextSettings, before, after, validate, beforeIndex);
  }

  if (!valueHasSettingType(definition, change.value)) {
    return {
      refused: `ruleset setting ${change.targetId} must be a value of type ${definition.type}`,
    };
  }
  if (change.operation === "add") {
    if (present) {
      return { refused: `ruleset setting ${change.targetId} already exists` };
    }
  } else {
    if (!present) {
      return { refused: `ruleset setting ${change.targetId} was not found` };
    }
    before = cloneValue(nextSettings[change.targetId]);
  }
  insertEntry(
    nextSettings,
    change.targetId,
    cloneValue(change.value),
    change.operation === "add" ? change.index : undefined,
  );
  after = cloneValue(change.value);

  return finishChange(next, nextSettings, before, after, validate, beforeIndex);
}

/**
 * The change that undoes an applied one: an add inverts to a remove, a
 * remove to an add of the `before` object or setting value, and an edit
 * to an edit restoring the `before`. The inverse follows from the applied
 * change and its recorded before/after — an add had no before, so it
 * inverts to a remove; otherwise the inverse restores the before, as an
 * add when nothing stood after it and as an edit when something did. A
 * malformed stored before (say a settings value of null, read back by the
 * accessor's fallback) still inverts to a change restoring it, which
 * applying then refuses as wrongly shaped instead of silently dropping
 * the entry. Applying the inverse to the applied content and settings
 * gives the originals back. The inverse of a remove is an add carrying
 * the recorded change's `index` when it has one, so the restored
 * object goes back at its original position (decision #328); a remove
 * recorded before that position was kept appends at the end instead.
 */
export function invertChange(
  change: RulesetChange,
  before: unknown,
  after: unknown,
): RulesetChange {
  const base: RulesetChange = {
    kind: change.kind,
    operation: "remove",
    targetId: change.targetId,
    ...(change.parentId !== undefined ? { parentId: change.parentId } : {}),
  };
  if (change.operation === "add") {
    return base;
  }
  const operation = after === null || after === undefined ? "add" : "edit";
  const index =
    operation === "add" && validIndex(change.index)
      ? { index: change.index }
      : {};
  if (change.kind === "setting") {
    return { ...base, operation, ...index, value: cloneValue(before) };
  }
  const object = cloneRecord(before as RulesetChangeObject);
  return { ...base, operation, ...index, object };
}

/**
 * The change as it is recorded for an applied one (#322): a remove
 * records the index its object occupied — the apply result's
 * `beforeIndex` — so undoing it later restores the object at its
 * original position (decision #328). Every other change records as
 * it was applied, unchanged.
 */
export function recordedChange(
  change: RulesetChange,
  beforeIndex: number | null,
): RulesetChange {
  if (change.operation !== "remove" || !validIndex(beforeIndex)) {
    return change;
  }
  return { ...change, index: beforeIndex };
}

/** What an applied change left recorded, beside the ruleset it applied to. */
export interface RecordedRulesetChange {
  change: RulesetChange;
  /** The object (or setting value) before the change, or null. */
  before: unknown;
  /** The object (or setting value) after the change, or null. */
  after: unknown;
}

/** An undo's result: the inverse applied, with the inverse change itself. */
export type UndoChangeResult =
  | {
      content: RulesetContent;
      settings: RulesetSettings;
      before: unknown;
      after: unknown;
      beforeIndex: number | null;
      /** The inverse change that was applied to undo the recorded one. */
      inverse: RulesetChange;
    }
  | { refused: string };

function changeNoun(change: RulesetChange): string {
  if (change.kind === "setting") return "ruleset setting";
  if (change.kind === "stat" || change.kind === "meter") {
    return RULES_KIND_SECTIONS[change.kind].objectNoun;
  }
  return KIND_SECTIONS[change.kind].objectNoun;
}

/**
 * What stands at a change's target in the given input — present with
 * its value, or absent — for undo's changed-since check (#322). An
 * unknown kind reads as neither, so the caller lets `applyChange`
 * refuse the inverse instead.
 */
function currentTarget(
  input: RulesetChangeInput,
  change: RulesetChange,
): { present: boolean; value: unknown } | null {
  if (!isRecord(input) || !isRecord(change)) return null;
  if (change.kind === "setting") {
    const settings = isRecord(input.settings) ? input.settings : {};
    return hasOwn(settings, change.targetId)
      ? { present: true, value: settings[change.targetId] }
      : { present: false, value: null };
  }
  if (change.kind === "stat" || change.kind === "meter") {
    if (!isRecord(input.content)) return null;
    if (!isRecord(input.content.rules)) {
      return { present: false, value: null };
    }
    const section = RULES_KIND_SECTIONS[change.kind].section;
    const entries = input.content.rules[section];
    return isRecord(entries) && hasOwn(entries, change.targetId)
      ? { present: true, value: entries[change.targetId] }
      : { present: false, value: null };
  }
  if (
    change.kind !== "move" &&
    change.kind !== "oracle-table" &&
    change.kind !== "asset"
  ) {
    return null;
  }
  if (!isRecord(input.content)) return null;
  if (!isNonEmptyString(change.parentId)) {
    return { present: false, value: null };
  }
  const parent = findCollection(
    input.content[KIND_SECTIONS[change.kind].section],
    change.parentId,
  );
  const contents = parent?.contents;
  const entry = isRecord(contents)
    ? findEntry(contents, change.targetId)
    : undefined;
  return entry
    ? { present: true, value: entry.value }
    : { present: false, value: null };
}

/**
 * Undoes one recorded applied change on the ruleset as it now stands
 * (#322, decisions #307 and #328): builds the inverse with
 * `invertChange` and applies it with `applyChange`, returning the new
 * content and settings with the inverse's before/after and the
 * inverse change itself — or a refusal. Undo is refused, naming the
 * object, when what stands at the target is no longer what the
 * recorded change left there (its `after`): a later change edited,
 * removed or put it back differently, so undoing would silently
 * overwrite that later work. The inputs are never mutated, as in
 * `applyChange`.
 */
export function undoChange(
  input: RulesetChangeInput,
  recorded: RecordedRulesetChange,
  validate: RulesetContentValidator,
): UndoChangeResult {
  if (!isRecord(recorded) || !isRecord(recorded.change)) {
    return { refused: "recorded change must be an object" };
  }
  const change = recorded.change;
  const inverse = invertChange(change, recorded.before, recorded.after);
  const current = currentTarget(input, change);
  if (current) {
    const expectedPresent =
      recorded.after !== null && recorded.after !== undefined;
    const unchanged =
      current.present === expectedPresent &&
      (!current.present || jsonEqual(current.value, recorded.after));
    if (!unchanged) {
      return {
        refused: `${changeNoun(change)} ${change.targetId} has changed since this change was applied`,
      };
    }
  }
  const result = applyChange(input, inverse, validate);
  if ("refused" in result) return result;
  return { ...result, inverse };
}
