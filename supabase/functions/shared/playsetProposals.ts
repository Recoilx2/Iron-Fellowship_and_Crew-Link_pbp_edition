/**
 * Playset proposals as pure shape checks (tickets #378 and #393,
 * spec #250): the one NPC, location, lore entry, random table, plot
 * step or introduction the builder for a playset proposes with its
 * `propose_playset_item` tool, checked before the proposal is shown
 * anywhere.
 *
 * One shared source for the browser and the functions server, which
 * is why this file pulls in nothing outside the shared folder: the
 * server runs with web-standard APIs only and no npm packages, and
 * its one sibling import is the random table range check (#366) a
 * random table proposal is checked with. The builder server checks
 * every tool call with `checkPlaysetProposal` before saving it
 * pending (or invalid, naming its problem); the proposal cards and
 * the edit form (#379, #381) validate with the same check, so a
 * proposal the server saved pending is a proposal the card can read,
 * field for field.
 *
 * The shape, per kind:
 * - `npc`: `name`, an optional `voice` (how they talk) text, an
 *   optional `rank` (one of the five difficulties, #725), optional
 *   `gmDetails` (the playset NPC GM details fields), and optional
 *   Markdown `notes` (`public`, `gmOnly`).
 * - `location`: `name`, optional `gmDetails` (the playset location
 *   GM details fields, `fields` among them a text-by-text record),
 *   optional Markdown `notes`, and an optional
 *   `mapBackgroundImageFilename` naming an uploaded image by its
 *   file name (#383); whether that image exists is the card's
 *   check, not this shape check's.
 * - `lore`: `name` and optional Markdown `notes`; a lore entry has
 *   no GM details of its own.
 * - `random-table`: `name`, an optional `dieSize` (null or unset is
 *   the default d100) and `rows` of low/high/result whose ranges the
 *   shared range check covers die face for die face; a table with a
 *   gap or overlap is refused naming the range problem.
 * - `plot-step`: `title`, and optional `summary` and GM-only
 *   `details` text; an older pending plot step is read as a scene
 *   (#866): its title stays the title, its summary becomes the
 *   scene's `intent` and its GM-only details the scene's `notes`.
 * - `scene`: `title`, and optional Markdown `opening`, `stakes`,
 *   `intent` and `notes` text (#866).
 * - `introduction`: `introduction`, the Markdown text that
 *   replaces the playset's current introduction.
 * A random table, a plot step and an introduction have no voice, GM
 * details or notes, as the stored items have none; a scene's single
 * `notes` text is its GM-only scene notes, as the stored scene
 * carries.
 *
 * Nothing here throws: a non-object, an unknown kind, a missing or
 * blank name (or title, or introduction text), and every field of
 * the wrong shape are refusals naming the problem, because the
 * server side checks a model's tool-call arguments, which are never
 * trusted.
 */
import {
  checkRanges,
  isRandomTableRows,
  type RandomTableRow,
} from "./randomTableRanges.ts";

/**
 * A roll range as every view prints it (#683): one number for a
 * single face, otherwise low to high with spaces, as the oracle
 * dialog prints a roll range. The proposal card, the playset page
 * and the oracle dialog all read this so a range is printed one way
 * everywhere.
 */
export function formatRangeText(low: number, high: number): string {
  return low === high ? `${low}` : `${low} - ${high}`;
}

export type PlaysetProposalKind =
  | "npc"
  | "location"
  | "lore"
  | "random-table"
  | "plot-step"
  | "scene"
  | "introduction";

/**
 * The GM detail field names an NPC proposal may carry (#364's fields,
 * camelCase), in proposal order. The one list both the shape check
 * below and the builder tool's `gmDetails` schema (#679) read, so the
 * names the model is told are the names the check accepts.
 */
export const PLAYSET_NPC_GM_DETAILS_FIELDS = [
  "goal",
  "role",
  "descriptor",
  "disposition",
  "activity",
  "firstLook",
  "revealedAspect",
] as const;

/**
 * The GM detail field names a location proposal may carry (#363's
 * fields, camelCase), including `fields`, the text-by-text record.
 * Read by the shape check below and the builder tool's `gmDetails`
 * schema (#679) alike, as the NPC list is.
 */
export const PLAYSET_LOCATION_GM_DETAILS_FIELDS = [
  "descriptor",
  "trouble",
  "locationFeatures",
  "fields",
] as const;

/** The GM details an NPC proposal may carry (#364's fields, camelCase). */
export interface PlaysetNPCGMDetailsProposal {
  goal?: string;
  role?: string;
  descriptor?: string;
  disposition?: string;
  activity?: string;
  firstLook?: string;
  revealedAspect?: string;
}

/** The GM details a location proposal may carry (#363's fields, camelCase). */
export interface PlaysetLocationGMDetailsProposal {
  fields?: Record<string, string>;
  descriptor?: string;
  trouble?: string;
  locationFeatures?: string;
}

/** Markdown notes, public and GM-only (one note each, as stored). */
export interface PlaysetProposalNotes {
  public?: string;
  gmOnly?: string;
}

/**
 * The ranks an NPC proposal may carry (#725): the five difficulties,
 * as the stored NPC `rank` column reads them.
 */
export const PLAYSET_NPC_RANKS = [
  "troublesome",
  "dangerous",
  "formidable",
  "extreme",
  "epic",
] as const;

/** One NPC rank (#725). */
export type PlaysetNPCRank = (typeof PLAYSET_NPC_RANKS)[number];

export interface PlaysetNPCProposal {
  kind: "npc";
  name: string;
  voice?: string;
  rank?: PlaysetNPCRank;
  gmDetails?: PlaysetNPCGMDetailsProposal;
  notes?: PlaysetProposalNotes;
}

export interface PlaysetLocationProposal {
  kind: "location";
  name: string;
  gmDetails?: PlaysetLocationGMDetailsProposal;
  notes?: PlaysetProposalNotes;
  /**
   * The file name of an image uploaded to the playset's builder
   * folder, proposed as this location's map background (#383).
   * The card checks the image exists before offering Apply.
   */
  mapBackgroundImageFilename?: string;
}

export interface PlaysetLoreProposal {
  kind: "lore";
  name: string;
  notes?: PlaysetProposalNotes;
}

/**
 * A proposed random table (#393, #366's fields): its die size (null
 * or unset rolls a d100) and its rows in order. The range check over
 * them runs in `checkPlaysetProposal`.
 */
export interface PlaysetRandomTableProposal {
  kind: "random-table";
  name: string;
  dieSize?: number | null;
  rows: RandomTableRow[];
}

/** A proposed plot step (#393, #367's fields): applied last. */
export interface PlaysetPlotStepProposal {
  kind: "plot-step";
  title: string;
  summary?: string;
  details?: string;
}

/**
 * A proposed scene (#866, spec #708 story 21): a set piece in an
 * adventure's first chapter when applied. `opening`, `stakes`,
 * `intent` and the single GM-only `notes` are Markdown text, as the
 * stored scene carries them.
 */
export interface PlaysetSceneProposal {
  kind: "scene";
  title: string;
  opening?: string;
  stakes?: string;
  intent?: string;
  notes?: string;
}

/** A proposed introduction (#393): replaces the playset's own text. */
export interface PlaysetIntroductionProposal {
  kind: "introduction";
  introduction: string;
}

/** One checked playset proposal: the item the model proposed. */
export type PlaysetProposal =
  | PlaysetNPCProposal
  | PlaysetLocationProposal
  | PlaysetLoreProposal
  | PlaysetRandomTableProposal
  | PlaysetPlotStepProposal
  | PlaysetSceneProposal
  | PlaysetIntroductionProposal;

/** The shape check's verdict: sound, or the first problem named. */
export type PlaysetProposalCheck =
  | { ok: true; proposal: PlaysetProposal }
  | { problem: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

/** The `voice` problem, or null when it is absent or text. */
function voiceProblem(value: unknown): string | null {
  if (value === undefined || isText(value)) return null;
  return "an NPC proposal's voice must be text";
}

/** The `rank` problem, or null when it is absent or one of the five (#725). */
function rankProblem(value: unknown): string | null {
  if (value === undefined) return null;
  if (
    !isText(value) ||
    !(PLAYSET_NPC_RANKS as readonly string[]).includes(value)
  ) {
    return (
      "an npc proposal's rank must be troublesome, dangerous, " +
      "formidable, extreme or epic"
    );
  }
  return null;
}

/**
 * The notes problem, or null: notes are an optional object whose
 * `public` and `gmOnly` members, when carried, are Markdown text.
 */
function notesProblem(value: unknown): string | null {
  if (value === undefined) return null;
  if (!isRecord(value)) return "a proposal's notes must be an object";
  for (const field of Object.keys(value)) {
    if (field !== "public" && field !== "gmOnly") {
      return `a proposal's notes have no ${field} note`;
    }
    if (!isText(value[field])) {
      return `a proposal's ${field} note must be text`;
    }
  }
  return null;
}

/** The GM details problem for one kind, or null when the shape holds. */
function gmDetailsProblem(
  kind: PlaysetProposalKind,
  value: unknown,
): string | null {
  if (value === undefined) return null;
  if (kind === "lore") {
    return "a lore proposal has no gmDetails";
  }
  if (!isRecord(value)) return "a proposal's gmDetails must be an object";
  const allowed: Record<string, readonly string[]> = {
    npc: PLAYSET_NPC_GM_DETAILS_FIELDS,
    location: PLAYSET_LOCATION_GM_DETAILS_FIELDS,
  };
  for (const [field, fieldValue] of Object.entries(value)) {
    if (!allowed[kind].includes(field)) {
      return `a ${kind} proposal's gmDetails have no ${field} field`;
    }
    if (field === "fields") {
      if (!isRecord(fieldValue)) {
        return "a location proposal's gmDetails fields must be an object";
      }
      for (const [entryKey, entryValue] of Object.entries(fieldValue)) {
        if (!isText(entryValue)) {
          return `a location proposal's gmDetails fields entry ${entryKey} must be text`;
        }
      }
    } else if (!isText(fieldValue)) {
      return `a proposal's gmDetails ${field} must be text`;
    }
  }
  return null;
}

/** The problem for a field a kind does not carry, or null (#393). */
function otherKindFieldProblem(
  kind: PlaysetProposalKind,
  value: Record<string, unknown>,
): string | null {
  const article = kind === "introduction" ? "an" : "a";
  if (value.voice !== undefined) {
    return `${article} ${kind} proposal has no voice`;
  }
  if (value.rank !== undefined) {
    return `${article} ${kind} proposal has no rank`;
  }
  if (value.gmDetails !== undefined) {
    return `${article} ${kind} proposal has no gmDetails`;
  }
  if (value.notes !== undefined && kind !== "scene") {
    return `${article} ${kind} proposal has no notes`;
  }
  return null;
}

/** The uuid pattern the apply function requires of a location id (#683). */
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The problem for a field the apply function refuses (#683): `id`,
 * `parentLocationId` and `mapBackgroundImageFilename` belong to a
 * location proposal alone, and a location's `id` and
 * `parentLocationId` must be uuids, as the apply function refuses
 * anything else rather than writing it. A JSON null counts as
 * absent, as the apply function reads it. This runs for every kind
 * before the kind-specific checks, so a plot step or introduction
 * carrying these fields is refused here too.
 */
function applyRefusedFieldProblem(
  kind: PlaysetProposalKind,
  value: Record<string, unknown>,
): string | null {
  const article = kind === "introduction" ? "an" : "a";
  if (value.id !== undefined && value.id !== null) {
    if (kind !== "location") {
      return `${article} ${kind} proposal has no id`;
    }
    if (!isText(value.id) || !UUID_PATTERN.test(value.id)) {
      return "a location proposal's id must be a uuid";
    }
  }
  if (
    value.parentLocationId !== undefined &&
    value.parentLocationId !== null
  ) {
    if (kind !== "location") {
      return `${article} ${kind} proposal has no parentLocationId`;
    }
    if (
      !isText(value.parentLocationId) ||
      !UUID_PATTERN.test(value.parentLocationId)
    ) {
      return "a location proposal's parentLocationId must be a uuid";
    }
  }
  if (
    value.mapBackgroundImageFilename !== undefined &&
    value.mapBackgroundImageFilename !== null &&
    kind !== "location"
  ) {
    return `${article} ${kind} proposal has no mapBackgroundImageFilename`;
  }
  return null;
}

/** The problem for one plot step text field, or null when absent or text. */
function plotStepTextProblem(
  field: "summary" | "details",
  value: unknown,
): string | null {
  if (value === undefined || isText(value)) return null;
  return `a plot-step proposal's ${field} must be text`;
}

/** The problem for one scene text field, or null when absent or text. */
function sceneTextProblem(
  field: "opening" | "stakes" | "intent" | "notes",
  value: unknown,
): string | null {
  if (value === undefined || isText(value)) return null;
  return `a scene proposal's ${field} must be text`;
}

/**
 * The problem with one random table's die size and rows, or null:
 * the rows' shape first (each a low, a high and result text), then
 * the shared range check (#366) over them, its problem — a gap or
 * overlap named face for face — carried through as this proposal's.
 */
function randomTableProblem(value: Record<string, unknown>): string | null {
  const dieSize = value.dieSize;
  if (
    dieSize !== undefined &&
    dieSize !== null &&
    typeof dieSize !== "number"
  ) {
    return "a random-table proposal's dieSize must be a number";
  }
  const rows = value.rows;
  if (rows === undefined) {
    return "a random-table proposal must have rows";
  }
  if (!isRandomTableRows(rows)) {
    return "a random-table proposal's rows must each carry a low, a high and result text";
  }
  const ranges = checkRanges({
    dieSize: typeof dieSize === "number" ? dieSize : null,
    rows,
  });
  return "problem" in ranges ? ranges.problem : null;
}

/**
 * Checks one proposed playset item's shape. Returns the proposal as
 * checked, or the first problem found — a non-object, an unknown
 * kind, a missing or blank name (a plot step's title, an
 * introduction's text), or a field of the wrong shape (a voice, GM
 * detail or note that is not text, GM details the kind does not
 * carry, a random table whose ranges the range check refuses). The
 * value is never mutated or trusted beyond the fields named here.
 */
export function checkPlaysetProposal(value: unknown): PlaysetProposalCheck {
  if (!isRecord(value)) {
    return { problem: "a playset proposal must be an object" };
  }
  const kind = value.kind;
  if (
    kind !== "npc" &&
    kind !== "location" &&
    kind !== "lore" &&
    kind !== "random-table" &&
    kind !== "plot-step" &&
    kind !== "scene" &&
    kind !== "introduction"
  ) {
    return { problem: `unknown playset proposal kind ${String(kind)}` };
  }
  const refusedField = applyRefusedFieldProblem(kind, value);
  if (refusedField) return { problem: refusedField };
  if (kind === "introduction") {
    if (!isText(value.introduction) || !value.introduction.trim()) {
      return {
        problem: "an introduction proposal must have introduction text",
      };
    }
    const otherField = otherKindFieldProblem(kind, value);
    if (otherField) return { problem: otherField };
    return { ok: true, proposal: value as unknown as PlaysetProposal };
  }
  if (kind === "plot-step") {
    if (!isText(value.title) || !value.title.trim()) {
      return { problem: "a plot-step proposal must have a title" };
    }
    for (const field of ["summary", "details"] as const) {
      const textProblem = plotStepTextProblem(field, value[field]);
      if (textProblem) return { problem: textProblem };
    }
    const otherField = otherKindFieldProblem(kind, value);
    if (otherField) return { problem: otherField };
    // An older pending plot step is read as a scene (#866): its
    // title stays, its summary becomes the intent and its GM-only
    // details the notes, under the scene kind.
    const scene: PlaysetSceneProposal = {
      kind: "scene",
      title: value.title as string,
    };
    if (value.summary !== undefined) scene.intent = value.summary as string;
    if (value.details !== undefined) scene.notes = value.details as string;
    return { ok: true, proposal: scene };
  }
  if (kind === "scene") {
    if (!isText(value.title) || !value.title.trim()) {
      return { problem: "a scene proposal must have a title" };
    }
    for (const field of ["opening", "stakes", "intent", "notes"] as const) {
      const textProblem = sceneTextProblem(field, value[field]);
      if (textProblem) return { problem: textProblem };
    }
    const otherField = otherKindFieldProblem(kind, value);
    if (otherField) return { problem: otherField };
    return { ok: true, proposal: value as unknown as PlaysetProposal };
  }
  if (!isText(value.name) || !value.name.trim()) {
    return { problem: `a ${kind} proposal must have a name` };
  }
  if (
    kind === "location" &&
    value.mapBackgroundImageFilename !== undefined &&
    value.mapBackgroundImageFilename !== null
  ) {
    if (
      !isText(value.mapBackgroundImageFilename) ||
      !value.mapBackgroundImageFilename.trim()
    ) {
      return {
        problem:
          "a location proposal's mapBackgroundImageFilename must be " +
          "the file name of an uploaded image",
      };
    }
  }
  if (kind === "random-table") {
    const tableProblem = randomTableProblem(value);
    if (tableProblem) return { problem: tableProblem };
    const otherField = otherKindFieldProblem(kind, value);
    if (otherField) return { problem: otherField };
    return { ok: true, proposal: value as unknown as PlaysetProposal };
  }
  if (kind === "npc") {
    const voice = voiceProblem(value.voice);
    if (voice) return { problem: voice };
    const rank = rankProblem(value.rank);
    if (rank) return { problem: rank };
  } else if (value.voice !== undefined) {
    return { problem: `a ${kind} proposal has no voice` };
  } else if (value.rank !== undefined) {
    return { problem: `a ${kind} proposal has no rank` };
  }
  const gmDetails = gmDetailsProblem(kind, value.gmDetails);
  if (gmDetails) return { problem: gmDetails };
  const notes = notesProblem(value.notes);
  if (notes) return { problem: notes };
  return { ok: true, proposal: value as unknown as PlaysetProposal };
}
