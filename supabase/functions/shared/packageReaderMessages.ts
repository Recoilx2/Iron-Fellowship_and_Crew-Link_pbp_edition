/**
 * Package problem messages (#807): turns Ajv schema errors on a
 * package manifest into the plain messages of format section 10 —
 * the file, the item (by kind, position, key and name where the
 * manifest has them) and the field, e.g.
 * `adventure.json: npcs[2] "otto" (Otto Brandt): rank must be one of
 * troublesome, dangerous, formidable, extreme, epic.`
 *
 * Pure and dependency-free, shared between the browser and the
 * server functions, and importable by plain Node (relative `.ts`
 * imports, erasable types only). The reader caps the list at
 * `PACKAGE_PROBLEM_LIMIT` problems plus an "and N more" line.
 */

/** How many problems are listed before the "and N more" line. */
export const PACKAGE_PROBLEM_LIMIT = 50;

/**
 * The parts of an Ajv 6 error this formatter reads. Ajv 6 reports
 * `dataPath` (not `instancePath`) and the failing keyword's `params`.
 */
export interface PackageSchemaError {
  dataPath: string;
  schemaPath: string;
  keyword: string;
  message?: string;
  params: Record<string, unknown>;
}

/** The top-level lists whose entries are items with key and name. */
const TOP_LEVEL_KINDS = new Set([
  "books",
  "pictures",
  "places",
  "npcs",
  "lore",
  "tables",
  "handouts",
  "threats",
  "chapters",
]);

type PathSegment = string | number;

/** Splits an Ajv 6 dataPath (`.npcs[2].rank`) into its segments. */
function parseDataPath(dataPath: string): PathSegment[] {
  const segments: PathSegment[] = [];
  const pattern = /([^.[\]]+)|\[(\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(dataPath)) !== null) {
    if (match[1] !== undefined) segments.push(match[1]);
    else if (match[2] !== undefined) segments.push(Number(match[2]));
  }
  return segments;
}

/** Renders path segments the way the format's messages write them. */
function renderSegments(segments: readonly PathSegment[]): string {
  let rendered = "";
  for (const segment of segments) {
    if (typeof segment === "number") rendered += `[${segment}]`;
    else rendered += rendered === "" ? segment : `.${segment}`;
  }
  return rendered;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Walks the manifest along path segments; undefined when it leaves it. */
function valueAtPath(manifest: unknown, segments: readonly PathSegment[]): unknown {
  let current: unknown = manifest;
  for (const segment of segments) {
    if (typeof segment === "number") {
      if (!Array.isArray(current)) return undefined;
      current = current[segment];
    } else {
      if (!isPlainRecord(current)) return undefined;
      current = current[segment];
    }
  }
  return current;
}

interface ItemContext {
  /** `npcs[2]` or `chapters[0].scenes[3]`, without key and name. */
  path: string;
  /** The item's kind: its top-level list name. */
  kind: string;
  /** Segments after the item, naming the field the error is about. */
  rest: PathSegment[];
}

/**
 * Finds the item an error belongs to: a top-level list entry, or a
 * scene inside its chapter. Everything deeper (table rows, hex-map
 * cells, outcomes) belongs to that item, with the deeper path as the
 * field. Returns null for errors outside any item.
 */
function itemContext(segments: readonly PathSegment[]): ItemContext | null {
  const [first, firstIndex] = segments;
  if (typeof first !== "string" || typeof firstIndex !== "number") return null;
  if (!TOP_LEVEL_KINDS.has(first)) return null;

  // A scene inside a chapter is the item; its chapter is the path.
  const [second, secondIndex] = segments.slice(2);
  if (first === "chapters" && second === "scenes" && typeof secondIndex === "number") {
    return {
      path: `chapters[${firstIndex}].scenes[${secondIndex}]`,
      kind: first,
      rest: segments.slice(4),
    };
  }
  return {
    path: `${first}[${firstIndex}]`,
    kind: first,
    rest: segments.slice(2),
  };
}

/**
 * The item's identifying words after its path: `"otto" (Otto Brandt)`
 * — key in quotes, name or title in brackets, each only when the
 * manifest actually has it (a missing required name leaves the
 * brackets off).
 */
function itemLabels(manifest: unknown, pathSegments: readonly PathSegment[]): string {
  const item = valueAtPath(manifest, pathSegments);
  if (!isPlainRecord(item)) return "";
  const key = typeof item.key === "string" ? item.key : null;
  const rawLabel = typeof item.name === "string" ? item.name : item.title;
  const label = typeof rawLabel === "string" ? rawLabel : null;
  return `${key !== null ? ` "${key}"` : ""}${label !== null ? ` (${label})` : ""}`;
}

function typeWording(type: unknown): string {
  switch (type) {
    case "string":
      return "must be a string.";
    case "integer":
      return "must be a whole number.";
    case "number":
      return "must be a number.";
    case "boolean":
      return "must be true or false.";
    case "array":
      return "must be a list.";
    case "object":
      return "must be an object.";
    case "null":
      return "must be null.";
    default:
      return "is not valid.";
  }
}

function countWording(limit: unknown, one: string, many: string): string {
  return limit === 1 ? one : many;
}

/** The plain sentence for one schema error, field first. */
function problemSentence(
  error: PackageSchemaError,
  rest: readonly PathSegment[],
  itemKind: string | null,
): string {
  const restText = renderSegments(rest);
  const withField = (segment: string): string =>
    restText === "" ? segment : `${restText}.${segment}`;
  const field = restText === "" ? "this" : restText;
  const { keyword, params } = error;
  switch (keyword) {
    case "required": {
      const missing = String(params.missingProperty ?? "field");
      return `${withField(missing)} is required.`;
    }
    case "additionalProperties": {
      const extra = String(params.additionalProperty ?? "field");
      return `${withField(extra)} is not a known field.`;
    }
    case "enum": {
      const allowed = Array.isArray(params.allowedValues)
        ? params.allowedValues.map((value) => String(value)).join(", ")
        : "";
      return `${field} must be one of ${allowed}.`;
    }
    case "const":
      return `${field} must be ${JSON.stringify(params.allowedValue)}.`;
    case "type":
      return `${field} ${typeWording(params.type)}`;
    case "minimum":
      return `${field} must be at least ${String(params.limit)}.`;
    case "maximum":
      return `${field} must be at most ${String(params.limit)}.`;
    case "exclusiveMinimum":
      return `${field} must be more than ${String(params.limit)}.`;
    case "exclusiveMaximum":
      return `${field} must be less than ${String(params.limit)}.`;
    case "minLength":
      return `${field} must be at least ${String(params.limit)} ${countWording(params.limit, "character", "characters")}.`;
    case "maxLength":
      return `${field} must be at most ${String(params.limit)} ${countWording(params.limit, "character", "characters")}.`;
    case "minItems":
      return `${field} must have at least ${String(params.limit)} ${countWording(params.limit, "item", "items")}.`;
    case "maxItems":
      return `${field} must have at most ${String(params.limit)} ${countWording(params.limit, "item", "items")}.`;
    case "minProperties":
      return `${field} must have at least ${String(params.limit)} ${countWording(params.limit, "field", "fields")}.`;
    case "maxProperties":
      return `${field} must have at most ${String(params.limit)} ${countWording(params.limit, "field", "fields")}.`;
    case "uniqueItems":
      return `${field} must not have duplicate entries.`;
    case "pattern": {
      const last = rest[rest.length - 1];
      if (last === "file") return `${field} is not a valid path.`;
      if (last === "key" || typeof last === "number") {
        return `${field} is not a valid key.`;
      }
      return `${field} doesn't match the required pattern.`;
    }
    case "format":
      return `${field} has an invalid format.`;
    case "anyOf":
    case "oneOf":
      // The schema's only anyOf is a handout's text-or-picture: name
      // the fields it needs instead of gesturing at allowed shapes.
      if (itemKind === "handouts") return "text or picture is required.";
      return restText === ""
        ? "doesn't match one of the allowed shapes."
        : `${field} doesn't match one of the allowed shapes.`;
    default:
      return restText === "" ? "is not valid." : `${field} is not valid.`;
  }
}

/**
 * Formats every schema error on a manifest as a section 10 message:
 * `adventure.json: npcs[2] "otto" (Otto Brandt): rank must be one of
 * troublesome, dangerous, formidable, extreme, epic.` Errors inside
 * an `anyOf`/`oneOf` subschema are folded into their parent error so
 * one problem reads once, and exact repeats are dropped.
 */
export function formatPackageProblems(
  manifestPath: string,
  manifest: unknown,
  errors: readonly PackageSchemaError[],
): string[] {
  const messages: string[] = [];
  for (const error of errors) {
    // A subschema error of an anyOf/oneOf is part of its parent's
    // problem, already reported by the parent error itself.
    if (/\/(anyOf|oneOf)\/\d+\//.test(error.schemaPath)) continue;

    const segments = parseDataPath(error.dataPath);
    const item = itemContext(segments);
    let prefix = "";
    let rest: PathSegment[] = segments;
    if (item !== null) {
      const itemSegments = segments.slice(0, segments.length - item.rest.length);
      prefix = `${item.path}${itemLabels(manifest, itemSegments)}: `;
      rest = item.rest;
    } else if (segments[0] === "adventure") {
      prefix = "adventure: ";
      rest = segments.slice(1);
    } else if (
      typeof segments[0] === "string" &&
      TOP_LEVEL_KINDS.has(segments[0])
    ) {
      // A whole-list problem (too many items): the list is the subject.
      prefix = `${segments[0]}: `;
      rest = segments.slice(1);
    }
    // Anything else is about the manifest itself: no item prefix, and
    // the full path is the field (`stake is not a known field.`).
    const message = `${manifestPath}: ${prefix}${problemSentence(error, rest, item?.kind ?? null)}`;
    if (!messages.includes(message)) messages.push(message);
  }
  return messages;
}

/**
 * Caps a problem list at `limit` entries, ending with `and N more`
 * for the rest, so a badly broken package still reads as one list.
 */
export function truncatePackageProblems(
  problems: readonly string[],
  limit: number = PACKAGE_PROBLEM_LIMIT,
): string[] {
  if (problems.length <= limit) return [...problems];
  return [
    ...problems.slice(0, limit),
    `and ${problems.length - limit} more`,
  ];
}
