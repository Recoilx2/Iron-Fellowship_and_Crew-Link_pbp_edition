/**
 * Ruleset changes as pure functions (ticket #310, spec #248): applying a
 * builder proposal to a Datasworn ruleset package — adding, editing or
 * removing a move, an oracle table or an asset — without touching the
 * input, plus the inverse change that undoes an applied one.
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
 * A change names its kind, its operation, the target object's Datasworn
 * `_id`, the `_id` of the category or collection holding it (nested
 * categories and collections are searched), and — for an add or edit — the
 * full replacement object, whose `_id` must be the target. An add inserts
 * the object into the parent's contents dictionary under the last segment
 * of its `_id`, as Datasworn dictionaries are keyed. Nothing here throws:
 * a malformed change or content, a missing parent or target, a duplicate
 * add, and a validator problem are all refusals naming the problem,
 * because the server side applies changes built from a model's tool-call
 * arguments, which are never trusted.
 */

export type RulesetContent = Record<string, unknown>;

/** One Datasworn object (a move, an oracle table or an asset). */
export type RulesetChangeObject = Record<string, unknown>;

export type RulesetChangeKind = "move" | "oracle-table" | "asset";

export type RulesetChangeOperation = "add" | "edit" | "remove";

export interface RulesetChange {
  kind: RulesetChangeKind;
  operation: RulesetChangeOperation;
  /** The Datasworn `_id` of the object being added, edited or removed. */
  targetId: string;
  /** The `_id` of the category or collection containing the target. */
  parentId: string;
  /** The full new object, for an add or edit. */
  object?: RulesetChangeObject;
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
      /** The object before the change, or null when it did not exist. */
      before: RulesetChangeObject | null;
      /** The object after the change, or null when it no longer exists. */
      after: RulesetChangeObject | null;
    }
  | { refused: string };

const KIND_SECTIONS: Record<
  RulesetChangeKind,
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

/** The problem with a change itself, or null when it is well formed. */
function changeProblem(change: RulesetChange): string | null {
  const raw: unknown = change;
  if (!isRecord(raw)) return "change must be an object";
  if (
    raw.kind !== "move" &&
    raw.kind !== "oracle-table" &&
    raw.kind !== "asset"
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

/**
 * Applies one change to ruleset content. Returns the new content with the
 * object before and after (null where the object did not exist), or a
 * refusal naming the problem — including the validator's first problem
 * when the changed content fails its check. The input content and the
 * change's object are never mutated, and the returned content, `before`
 * and `after` share no objects with either.
 */
export function applyChange(
  content: RulesetContent,
  change: RulesetChange,
  validate: RulesetContentValidator,
): ApplyChangeResult {
  if (!isRecord(content)) return { refused: "ruleset content must be an object" };
  if (typeof validate !== "function") {
    return { refused: "a content validator is required" };
  }
  const problem = changeProblem(change);
  if (problem) return { refused: problem };

  const { section, parentNoun, objectNoun } = KIND_SECTIONS[change.kind];
  const next = cloneRecord(content);
  const parent = findCollection(next[section], change.parentId);
  if (!parent) {
    return { refused: `${parentNoun} ${change.parentId} was not found` };
  }
  if (parent.contents !== undefined && !isRecord(parent.contents)) {
    return {
      refused: `${parentNoun} ${change.parentId} has no contents object`,
    };
  }
  const contents: Record<string, unknown> = isRecord(parent.contents)
    ? parent.contents
    : (parent.contents = {});

  let before: RulesetChangeObject | null = null;
  let after: RulesetChangeObject | null = null;

  if (change.operation === "add") {
    const object = change.object as RulesetChangeObject;
    if (findEntry(contents, change.targetId)) {
      return {
        refused: `${objectNoun} ${change.targetId} already exists in ${parentNoun} ${change.parentId}`,
      };
    }
    const key = String(object._id).split("/").pop();
    if (!key) {
      return { refused: `${objectNoun} ${change.targetId} has no dictionary key` };
    }
    if (Object.prototype.hasOwnProperty.call(contents, key)) {
      return {
        refused: `${objectNoun} ${change.targetId} already exists in ${parentNoun} ${change.parentId}`,
      };
    }
    setOwn(contents, key, cloneRecord(object));
    after = cloneRecord(object);
  } else {
    const entry = findEntry(contents, change.targetId);
    if (!entry) {
      return {
        refused: `${objectNoun} ${change.targetId} was not found in ${parentNoun} ${change.parentId}`,
      };
    }
    before = cloneRecord(entry.value);
    if (change.operation === "edit") {
      const object = change.object as RulesetChangeObject;
      setOwn(contents, entry.key, cloneRecord(object));
      after = cloneRecord(object);
    } else {
      delete contents[entry.key];
    }
  }

  let validationProblem: string;
  try {
    validationProblem = validate(next);
  } catch (error) {
    return { refused: error instanceof Error ? error.message : String(error) };
  }
  if (typeof validationProblem !== "string") {
    return { refused: "content validator must return a string problem" };
  }
  if (validationProblem) return { refused: validationProblem };

  return { content: next, before, after };
}

/**
 * The change that undoes an applied one: an add inverts to a remove, a
 * remove to an add of the `before` object, and an edit to an edit
 * restoring the `before` object. The inverse follows from the recorded
 * before/after — no before is a remove, no after is an add of the before
 * object, both present is an edit back to it. Applying the inverse to
 * the applied content gives the original content back. (The inverse of
 * a remove is an add, so the restored object lands at the end of its
 * dictionary; restoring its original position is the undo ticket's
 * concern.)
 */
export function invertChange(
  change: RulesetChange,
  before: RulesetChangeObject | null,
  after: RulesetChangeObject | null,
): RulesetChange {
  const base = {
    kind: change.kind,
    targetId: change.targetId,
    parentId: change.parentId,
  };
  if (!before) {
    return { ...base, operation: "remove" };
  }
  const object = cloneRecord(before);
  return after
    ? { ...base, operation: "edit", object }
    : { ...base, operation: "add", object };
}
