/**
 * The package reader's first step (#807): a version 1 manifest
 * (`adventure.json` text) becomes the adventure document, checked
 * against the published schema, or comes back as a list of plain
 * problem messages (format section 10, via packageReaderMessages).
 * Refusals that never reach the schema — invalid JSON, an unknown
 * `format`, a newer `formatVersion` — are problems in the same list,
 * so callers show one kind of thing.
 *
 * The schema is the published file itself
 * (`docs/adventure-package.schema.json`, imported here, never copied)
 * compiled once with Ajv 6 gathering every error. An old
 * `playset.json` is upgraded to the adventure document by
 * `playsetUpgrade.ts` (section 11) instead of being read as a
 * manifest. Package checks beyond the schema (keys, references,
 * files) and the files' contents are later steps; this reader
 * accepts the package's file list (`filePaths`) now so those steps
 * join the same call without changing its shape.
 *
 * Shared between the browser and the server functions and importable
 * by plain Node: relative `.ts` imports, erasable types only.
 */
import Ajv from "ajv";

import schema from "../../../docs/adventure-package.schema.json" with {
  type: "json",
};

import type {
  AdventureDocument,
  AdventureHeaderDocument,
  AdventureRank,
  AdventureReference,
  BookDocument,
  ChapterDocument,
  ContentFilterDocument,
  HandoutDocument,
  HexCellDocument,
  HexMapDocument,
  LoreDocument,
  NpcDocument,
  PassageDocument,
  PictureDocument,
  PlaceDocument,
  SceneDocument,
  SceneOutcomesDocument,
  SuggestedRulesetDocument,
  TableDocument,
  TableRowDocument,
  ThreatDocument,
} from "./adventureDocument.ts";
import {
  formatPackageProblems,
  truncatePackageProblems,
  type PackageSchemaError,
} from "./packageReaderMessages.ts";
import { upgradePlaysetExport } from "./playsetUpgrade.ts";

/** The format name a v1 manifest carries. */
const PACKAGE_FORMAT = "adventure-package";

/** The newest format version this app reads. */
const READER_FORMAT_VERSION = 1;

/** Every rank an NPC or threat may carry (format sections 5.5, 5.9). */
const ADVENTURE_RANKS: readonly AdventureRank[] = [
  "troublesome",
  "dangerous",
  "formidable",
  "extreme",
  "epic",
];

/** The value as an adventure rank, or undefined when it is not one. */
function asAdventureRank(value: unknown): AdventureRank | undefined {
  return typeof value === "string" &&
    ADVENTURE_RANKS.includes(value as AdventureRank)
    ? (value as AdventureRank)
    : undefined;
}

/** What `readPackageManifest` reads. */
export interface ReadPackageManifestInput {
  /** The manifest's own path, named in every problem message. */
  manifestPath: string;
  /** The manifest file's text. */
  manifestText: string;
  /** The files in the package; later steps check the manifest's paths against it. */
  filePaths: readonly string[];
}

/** What `readPackageManifest` returns: the document, or the problems. */
export type ReadPackageManifestResult =
  | { document: AdventureDocument }
  | { problems: string[] };

// Draft-07, read with every error collected so a package reports all
// of its shape problems at once.
const manifestValidator = new Ajv({
  allErrors: true,
  logger: false,
}).compile(schema as unknown as Record<string, unknown>);

function isPlainObjectValue(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Drops every `x-` extension field, wherever it sits. */
function stripExtensionFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripExtensionFields);
  if (!isPlainObjectValue(value)) return value;
  const cleaned: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key.startsWith("x-")) continue;
    cleaned[key] = stripExtensionFields(entry);
  }
  return cleaned;
}

// The accessors below only run on a manifest the schema has accepted,
// so a value of the wrong type is treated as absent rather than
// trusted; the format's defaults then apply.

function asRecord(value: unknown): Record<string, unknown> {
  return isPlainObjectValue(value) ? value : {};
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringField(
  record: Record<string, unknown>,
  key: string,
  fallback = "",
): string {
  const value = record[key];
  return typeof value === "string" ? value : fallback;
}

function optionalStringField(
  record: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function numberField(
  record: Record<string, unknown>,
  key: string,
): number | undefined {
  const value = record[key];
  return typeof value === "number" ? value : undefined;
}

function booleanField(
  record: Record<string, unknown>,
  key: string,
  fallback: boolean,
): boolean {
  const value = record[key];
  return typeof value === "boolean" ? value : fallback;
}

/** A list of strings from the manifest: the items' references or tags. */
function stringListField(
  record: Record<string, unknown>,
  key: string,
): string[] {
  return asList(record[key]).filter(
    (entry): entry is string => typeof entry === "string",
  );
}

/** References stay keys (strings) from a package; see AdventureReference. */
function referenceListField(
  record: Record<string, unknown>,
  key: string,
): AdventureReference[] {
  return stringListField(record, key);
}

function optionalReferenceField(
  record: Record<string, unknown>,
  key: string,
): AdventureReference | undefined {
  return optionalStringField(record, key);
}

function appField(
  record: Record<string, unknown>,
): Record<string, unknown> | undefined {
  const value = record.app;
  return isPlainObjectValue(value) ? value : undefined;
}

function buildHeader(
  raw: Record<string, unknown>,
): AdventureHeaderDocument {
  let suggestedRuleset: SuggestedRulesetDocument | undefined;
  if (isPlainObjectValue(raw.suggestedRuleset)) {
    const ruleset: SuggestedRulesetDocument = {};
    const id = optionalStringField(raw.suggestedRuleset, "id");
    const name = optionalStringField(raw.suggestedRuleset, "name");
    if (id !== undefined) ruleset.id = id;
    if (name !== undefined) ruleset.name = name;
    // A ruleset left empty once its x- fields are dropped suggests none.
    if (id !== undefined || name !== undefined) suggestedRuleset = ruleset;
  }

  let contentFilter: ContentFilterDocument | undefined;
  if (isPlainObjectValue(raw.contentFilter)) {
    const presetId = optionalStringField(raw.contentFilter, "presetId");
    contentFilter = {
      lines: stringListField(raw.contentFilter, "lines"),
      ...(presetId !== undefined ? { presetId } : {}),
    };
  }

  return {
    name: stringField(raw, "name"),
    description: stringField(raw, "description"),
    introduction: stringField(raw, "introduction"),
    ...(suggestedRuleset !== undefined ? { suggestedRuleset } : {}),
    useSettingTruths: booleanField(raw, "useSettingTruths", false),
    ...(contentFilter !== undefined ? { contentFilter } : {}),
  };
}

function buildBook(raw: Record<string, unknown>): BookDocument {
  return {
    key: stringField(raw, "key"),
    title: stringField(raw, "title"),
    file: stringField(raw, "file"),
  };
}

function buildPicture(raw: Record<string, unknown>): PictureDocument {
  const kind = stringField(raw, "kind", "other");
  return {
    key: stringField(raw, "key"),
    file: stringField(raw, "file"),
    caption: stringField(raw, "caption"),
    tags: stringListField(raw, "tags"),
    kind: (["map", "portrait", "handout", "lore", "scene", "other"] as const).includes(
      kind as PictureDocument["kind"],
    )
      ? (kind as PictureDocument["kind"])
      : "other",
    hidden: booleanField(raw, "hidden", true),
  };
}

function buildHexCell(raw: Record<string, unknown>): HexCellDocument {
  const type = optionalStringField(raw, "type");
  const color = optionalStringField(raw, "color");
  return {
    row: numberField(raw, "row") ?? 0,
    col: numberField(raw, "col") ?? 0,
    ...(type === "location" || type === "path" ? { type } : {}),
    ...(color !== undefined ? { color } : {}),
    places: referenceListField(raw, "places"),
  };
}

function buildHexMap(
  raw: Record<string, unknown>,
): HexMapDocument | undefined {
  if (!isPlainObjectValue(raw.hexMap)) return undefined;
  const map = raw.hexMap;
  const rows = numberField(map, "rows");
  const cols = numberField(map, "cols");
  const hexSize = numberField(map, "hexSize");
  const background = optionalReferenceField(map, "background");
  const backgroundFit = optionalStringField(map, "backgroundFit");
  const strokeColor = optionalStringField(map, "strokeColor");
  const shownValue = map.shown;
  return {
    ...(rows !== undefined ? { rows } : {}),
    ...(cols !== undefined ? { cols } : {}),
    ...(hexSize !== undefined ? { hexSize } : {}),
    ...(background !== undefined ? { background } : {}),
    ...(backgroundFit === "contain" || backgroundFit === "cover"
      ? { backgroundFit }
      : {}),
    ...(strokeColor === "light" || strokeColor === "dark"
      ? { strokeColor }
      : {}),
    ...(typeof shownValue === "boolean" ? { shown: shownValue } : {}),
    cells: asList(map.cells)
      .filter(isPlainObjectValue)
      .map(buildHexCell),
  };
}

function buildPlace(raw: Record<string, unknown>): PlaceDocument {
  const parent = optionalReferenceField(raw, "parent");
  const hexMap = buildHexMap(raw);
  const app = appField(raw);
  return {
    key: stringField(raw, "key"),
    name: stringField(raw, "name"),
    ...(parent !== undefined ? { parent } : {}),
    description: stringField(raw, "description"),
    gmNotes: stringField(raw, "gmNotes"),
    descriptor: stringField(raw, "descriptor"),
    trouble: stringField(raw, "trouble"),
    features: stringField(raw, "features"),
    pictures: referenceListField(raw, "pictures"),
    ...(hexMap !== undefined ? { hexMap } : {}),
    hidden: booleanField(raw, "hidden", true),
    ...(app !== undefined ? { app } : {}),
  };
}

function buildNpc(raw: Record<string, unknown>): NpcDocument {
  const rank = asAdventureRank(raw.rank);
  const lastSeenAt = optionalReferenceField(raw, "lastSeenAt");
  const app = appField(raw);
  return {
    key: stringField(raw, "key"),
    name: stringField(raw, "name"),
    ...(rank !== undefined ? { rank } : {}),
    role: stringField(raw, "role"),
    wants: stringField(raw, "wants"),
    voice: stringField(raw, "voice"),
    pronouns: stringField(raw, "pronouns"),
    species: stringField(raw, "species"),
    callsign: stringField(raw, "callsign"),
    descriptor: stringField(raw, "descriptor"),
    disposition: stringField(raw, "disposition"),
    activity: stringField(raw, "activity"),
    firstLook: stringField(raw, "firstLook"),
    revealedAspect: stringField(raw, "revealedAspect"),
    ...(lastSeenAt !== undefined ? { lastSeenAt } : {}),
    description: stringField(raw, "description"),
    gmNotes: stringField(raw, "gmNotes"),
    pictures: referenceListField(raw, "pictures"),
    hidden: booleanField(raw, "hidden", true),
    ...(app !== undefined ? { app } : {}),
  };
}

function buildLore(raw: Record<string, unknown>): LoreDocument {
  const app = appField(raw);
  return {
    key: stringField(raw, "key"),
    name: stringField(raw, "name"),
    tags: stringListField(raw, "tags"),
    text: stringField(raw, "text"),
    gmNotes: stringField(raw, "gmNotes"),
    pictures: referenceListField(raw, "pictures"),
    hidden: booleanField(raw, "hidden", true),
    ...(app !== undefined ? { app } : {}),
  };
}

function buildTableRow(raw: Record<string, unknown>): TableRowDocument {
  return {
    low: numberField(raw, "low") ?? 0,
    high: numberField(raw, "high") ?? 0,
    result: stringField(raw, "result"),
  };
}

function buildTable(raw: Record<string, unknown>): TableDocument {
  return {
    key: stringField(raw, "key"),
    name: stringField(raw, "name"),
    die: numberField(raw, "die") ?? 100,
    gmOnly: booleanField(raw, "gmOnly", true),
    rows: asList(raw.rows).filter(isPlainObjectValue).map(buildTableRow),
  };
}

function buildHandout(raw: Record<string, unknown>): HandoutDocument {
  const picture = optionalReferenceField(raw, "picture");
  return {
    key: stringField(raw, "key"),
    title: stringField(raw, "title"),
    text: stringField(raw, "text"),
    ...(picture !== undefined ? { picture } : {}),
    hidden: booleanField(raw, "hidden", true),
  };
}

function buildThreat(raw: Record<string, unknown>): ThreatDocument {
  return {
    key: stringField(raw, "key"),
    name: stringField(raw, "name"),
    rank: asAdventureRank(raw.rank) ?? "dangerous",
    goal: stringField(raw, "goal"),
    description: stringField(raw, "description"),
    whenFull: stringField(raw, "whenFull"),
    notes: stringField(raw, "notes"),
    menaceTicks: numberField(raw, "menaceTicks") ?? 0,
    pictures: referenceListField(raw, "pictures"),
    hidden: booleanField(raw, "hidden", true),
  };
}

function buildOutcomes(
  raw: Record<string, unknown>,
): SceneOutcomesDocument | undefined {
  if (!isPlainObjectValue(raw.outcomes)) return undefined;
  return {
    win: stringField(raw.outcomes, "win"),
    lose: stringField(raw.outcomes, "lose"),
    skip: stringField(raw.outcomes, "skip"),
  };
}

function buildPassage(
  raw: Record<string, unknown>,
): PassageDocument | undefined {
  if (!isPlainObjectValue(raw.passage)) return undefined;
  const book = optionalReferenceField(raw.passage, "book");
  return {
    ...(book !== undefined ? { book } : {}),
    section: stringField(raw.passage, "section"),
  };
}

function buildScene(raw: Record<string, unknown>): SceneDocument {
  const outcomes = buildOutcomes(raw);
  const passage = buildPassage(raw);
  return {
    key: stringField(raw, "key"),
    title: stringField(raw, "title"),
    opening: stringField(raw, "opening"),
    stakes: stringField(raw, "stakes"),
    intent: stringField(raw, "intent"),
    ...(outcomes !== undefined ? { outcomes } : {}),
    npcs: referenceListField(raw, "npcs"),
    places: referenceListField(raw, "places"),
    handouts: referenceListField(raw, "handouts"),
    threats: referenceListField(raw, "threats"),
    pictures: referenceListField(raw, "pictures"),
    ...(passage !== undefined ? { passage } : {}),
    notes: stringField(raw, "notes"),
  };
}

function buildChapter(raw: Record<string, unknown>): ChapterDocument {
  return {
    key: stringField(raw, "key"),
    title: stringField(raw, "title"),
    summary: stringField(raw, "summary"),
    scenes: asList(raw.scenes)
      .filter(isPlainObjectValue)
      .map((scene) => buildScene(scene)),
  };
}

function buildDocument(
  manifest: Record<string, unknown>,
): AdventureDocument {
  const generator = optionalStringField(manifest, "generator");
  const entries = <T>(key: string, build: (raw: Record<string, unknown>) => T): T[] =>
    asList(manifest[key]).filter(isPlainObjectValue).map(build);
  return {
    formatVersion: 1,
    ...(generator !== undefined ? { generator } : {}),
    adventure: buildHeader(asRecord(manifest.adventure)),
    books: entries("books", buildBook),
    pictures: entries("pictures", buildPicture),
    places: entries("places", buildPlace),
    npcs: entries("npcs", buildNpc),
    lore: entries("lore", buildLore),
    tables: entries("tables", buildTable),
    handouts: entries("handouts", buildHandout),
    threats: entries("threats", buildThreat),
    chapters: entries("chapters", buildChapter),
  };
}

/**
 * Reads a version 1 package manifest into the adventure document.
 * Dispatches on `formatVersion` through this versioned step: version
 * 1 is read; a newer version is refused with the format's exact
 * message; an old `playset.json` is upgraded (section 11) instead.
 */
export function readPackageManifest(
  input: ReadPackageManifestInput,
): ReadPackageManifestResult {
  const { manifestPath, manifestText } = input;

  let parsed: unknown;
  try {
    parsed = JSON.parse(manifestText.replace(/^\uFEFF/, ""));
  } catch {
    return {
      problems: [`${manifestPath}: this file is not valid JSON.`],
    };
  }
  if (!isPlainObjectValue(parsed)) {
    return {
      problems: [
        `${manifestPath}: expected a JSON object at the top level.`,
      ],
    };
  }

  const manifestBase = manifestPath.split("/").pop() ?? manifestPath;
  if (manifestBase === "playset.json") {
    return upgradePlaysetExport(parsed, input.filePaths);
  }

  if (
    typeof parsed.format === "string" &&
    parsed.format !== PACKAGE_FORMAT
  ) {
    return {
      problems: [`${manifestPath}: unknown format "${parsed.format}".`],
    };
  }

  if (
    typeof parsed.formatVersion === "number" &&
    Number.isInteger(parsed.formatVersion) &&
    parsed.formatVersion > READER_FORMAT_VERSION
  ) {
    return {
      problems: [
        `This package uses format version ${parsed.formatVersion}; this app reads versions up to ${READER_FORMAT_VERSION}. Update the app, or export the package again from a version that matches.`,
      ],
    };
  }

  if (!manifestValidator(parsed)) {
    const errors = (manifestValidator.errors ?? []) as unknown as PackageSchemaError[];
    return {
      problems: truncatePackageProblems(
        formatPackageProblems(manifestPath, parsed, errors),
      ),
    };
  }

  const cleaned = stripExtensionFields(parsed) as Record<string, unknown>;
  return { document: buildDocument(cleaned) };
}
