/**
 * GM assistant proposals as pure shape checks (ticket #407, spec #251):
 * the items the assistant proposes with its `propose_campaign_item`
 * tool, checked before a proposal is shown anywhere.
 *
 * One shared source for the browser and the functions server, which is
 * why this file pulls in nothing outside the shared folder: the server
 * runs with web-standard APIs only and no npm packages. The GM
 * assistant server checks every tool call with `checkAssistantProposal`
 * before saving it pending (or invalid, naming its problem); the
 * proposal cards read a saved proposal field for field through the same
 * check, so a proposal the server saved pending is a proposal the card
 * can read.
 *
 * The shape, per kind:
 * - `npc`: `name` and `voice` (how they talk), both non-blank text. A
 *   new NPC comes with a voice so NPCs stay consistent (spec #251,
 *   user story 4); a proposal without one is invalid.
 * - `npc-edit` (#418): `name` (the existing NPC's exact current name,
 *   used to find them) and `changes` (the changed fields, each with its
 *   new value). The row fields must be non-blank text; the two notes
 *   fields may be blank, because replacing a note's text with nothing
 *   clears it. The server resolves the NPC and enriches the saved
 *   payload with `npcId` and the changed fields' `current` values,
 *   which the card previews beside the new ones and Apply uses to
 *   update the right NPC; both are optional here because the model's
 *   own arguments carry neither.
 * - `location`, `lore` and `note` (#408): text items — a `name` (a
 *   note's is its title), plus optional long text the item's note
 *   document holds when applied: a location's `description` (shared
 *   with players) and `gmDetails` (GM-only), a lore entry's `text`, a
 *   note's `body`. A note may also carry `shared` (boolean); absent, the
 *   note is GM-only. The name is required and non-blank; the long text
 *   fields are optional but must be text when present, and `shared`
 *   must be a boolean when present.
 *
 * Fields a kind does not name are ignored, not refused: later tickets
 * (#412's auto mark) extend the payload, and a saved proposal is never
 * re-refused by a check that has moved on.
 *
 * Whether the campaign has a linked world an NPC can be created or
 * edited in is not this check's call: it needs the campaign row, so the
 * server's proposal tools module checks it beside this shape check.
 *
 * Nothing here throws: a non-object, an unknown kind, a missing or
 * blank name or voice, and a field of the wrong shape are refusals
 * naming the problem, because the server side checks a model's
 * tool-call arguments, which are never trusted.
 */

export type AssistantProposalKind =
  | "npc"
  | "npc-edit"
  | "location"
  | "lore"
  | "note";

/** A proposed new NPC (#407): a name and how they talk. */
export interface AssistantNPCProposal {
  kind: "npc";
  name: string;
  voice: string;
}

/**
 * The fields an NPC edit may change (#418): the row's text columns the
 * read tools expose (name, pronouns, species, voice, rank, callsign),
 * and the NPC's two notes — `notes` (shared with players) and `gmNotes`
 * (GM-only), each replaced whole.
 */
export const NPC_EDIT_FIELDS = [
  "name",
  "pronouns",
  "species",
  "voice",
  "rank",
  "callsign",
  "notes",
  "gmNotes",
] as const;

/** One field an NPC edit may change. */
export type AssistantNPCEditField = (typeof NPC_EDIT_FIELDS)[number];

/**
 * The row fields among them: a blank value would be refused by the app
 * itself, so the check refuses it too. The notes fields may be blank
 * (clearing a note).
 */
const NPC_EDIT_ROW_FIELDS: readonly AssistantNPCEditField[] = [
  "name",
  "pronouns",
  "species",
  "voice",
  "rank",
  "callsign",
];

/** The changed fields of an NPC edit, each with its new value. */
export type AssistantNPCEditChanges = Partial<
  Record<AssistantNPCEditField, string>
>;

/**
 * A proposed edit to an existing NPC (#418). `npcId` and `current` are
 * the server's enrichment, saved with the proposal once the NPC is
 * resolved in the campaign's world: the id Apply updates, and the
 * changed fields' current values the card previews beside the new ones.
 */
export interface AssistantNPCEditProposal {
  kind: "npc-edit";
  /** The NPC's exact current name, as the model named them. */
  name: string;
  /** The changed fields, new values. */
  changes: AssistantNPCEditChanges;
  /** The NPC's id, resolved by the server's world-filtered read. */
  npcId?: string;
  /** The changed fields' current values, read when the proposal was checked. */
  current?: Partial<Record<AssistantNPCEditField, string>>;
}

/** One checked GM assistant proposal: the item the model proposed. */
export type AssistantProposal =
  | AssistantNPCProposal
  | AssistantNPCEditProposal
  | AssistantLocationProposal
  | AssistantLoreProposal
  | AssistantNoteProposal;

/**
 * A proposed new location (#408): a name, plus optional long text —
 * `description` (shared with players) and `gmDetails` (GM-only) — each
 * living in the new location's note documents when applied.
 */
export interface AssistantLocationProposal {
  kind: "location";
  name: string;
  description?: string;
  gmDetails?: string;
}

/**
 * A proposed new lore entry (#408): a name, plus optional `text` living
 * in the new entry's note document when applied.
 */
export interface AssistantLoreProposal {
  kind: "lore";
  name: string;
  text?: string;
}

/**
 * A proposed new campaign note (#408): `name` is the note's title and
 * `body` its text, living in the note's document when applied. `shared`
 * is optional; absent, the note is GM-only.
 */
export interface AssistantNoteProposal {
  kind: "note";
  name: string;
  body?: string;
  shared?: boolean;
}

/** The shape check's verdict: sound, or the first problem named. */
export type AssistantProposalCheck =
  | { ok: true; proposal: AssistantProposal }
  | { problem: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

/** The problem with one required text field, or null when it holds. */
function requiredTextProblem(
  kind: AssistantProposalKind,
  field: string,
  value: unknown,
): string | null {
  // "an npc", "an npc-edit" (as the existing messages read), "a
  // location", "a lore entry", "a note".
  const article = kind === "npc" || kind === "npc-edit" ? "an" : "a";
  if (!isText(value) || !value.trim()) {
    return `${article} ${kind} proposal must have a ${field}`;
  }
  return null;
}

/**
 * The location, lore and note branch of the shape check (#408): the
 * required non-blank name, the optional long-text fields (each text
 * when present), and — for a note — the optional boolean `shared`.
 */
function checkTextItemProposal(
  value: Record<string, unknown>,
  kind: "location" | "lore" | "note",
  textFields: readonly string[],
): AssistantProposalCheck {
  const name = requiredTextProblem(kind, "name", value.name);
  if (name) return { problem: name };
  for (const field of textFields) {
    if (field in value && !isText(value[field])) {
      return { problem: `a ${kind} proposal's ${field} must be text` };
    }
  }
  if (kind === "note" && "shared" in value && typeof value.shared !== "boolean") {
    return { problem: "a note proposal's shared must be a boolean" };
  }
  return { ok: true, proposal: value as unknown as AssistantProposal };
}

/**
 * The npc-edit branch of the shape check (#418): the name that finds
 * the NPC, the changed fields (at least one known field, each text,
 * row fields non-blank), and the server-enriched fields when present.
 */
function checkNPCEditProposal(
  value: Record<string, unknown>,
): AssistantProposalCheck {
  const kind: AssistantProposalKind = "npc-edit";
  const name = requiredTextProblem(kind, "name", value.name);
  if (name) return { problem: name };
  const changes = value.changes;
  if (!isRecord(changes)) {
    return { problem: `an ${kind} proposal must have changes` };
  }
  let known = 0;
  for (const field of NPC_EDIT_FIELDS) {
    if (!(field in changes)) continue;
    const fieldValue = changes[field];
    if (!isText(fieldValue)) {
      return { problem: `an ${kind} proposal's ${field} change must be text` };
    }
    if (NPC_EDIT_ROW_FIELDS.includes(field) && !fieldValue.trim()) {
      return {
        problem: `an ${kind} proposal's ${field} change must not be blank`,
      };
    }
    known += 1;
  }
  if (known === 0) {
    return { problem: `an ${kind} proposal must change at least one field` };
  }
  // The server-enriched fields, when present, must hold their shape: a
  // saved proposal the card and Apply read field for field.
  if ("npcId" in value && (!isText(value.npcId) || !value.npcId.trim())) {
    return { problem: `an ${kind} proposal's npcId must be text` };
  }
  if ("current" in value) {
    if (!isRecord(value.current)) {
      return { problem: `an ${kind} proposal's current values must be an object` };
    }
    for (const [field, currentValue] of Object.entries(value.current)) {
      if (!isText(currentValue)) {
        return {
          problem: `an ${kind} proposal's current ${field} must be text`,
        };
      }
    }
  }
  return { ok: true, proposal: value as unknown as AssistantProposal };
}

/**
 * Checks one proposed item's shape. Returns the proposal as checked,
 * or the first problem found — a non-object, an unknown kind, a
 * missing or blank name or voice, or a field of the wrong shape. The
 * value is never mutated or trusted beyond the fields named here.
 */
export function checkAssistantProposal(
  value: unknown,
): AssistantProposalCheck {
  if (!isRecord(value)) {
    return { problem: "a proposal must be an object" };
  }
  const kind = value.kind;
  if (
    kind !== "npc" &&
    kind !== "npc-edit" &&
    kind !== "location" &&
    kind !== "lore" &&
    kind !== "note"
  ) {
    return { problem: `unknown proposal kind ${String(kind)}` };
  }
  if (kind === "npc-edit") {
    return checkNPCEditProposal(value);
  }
  if (kind === "location") {
    return checkTextItemProposal(value, kind, ["description", "gmDetails"]);
  }
  if (kind === "lore") {
    return checkTextItemProposal(value, kind, ["text"]);
  }
  if (kind === "note") {
    return checkTextItemProposal(value, kind, ["body"]);
  }
  const name = requiredTextProblem(kind, "name", value.name);
  if (name) return { problem: name };
  const voice = requiredTextProblem(kind, "voice", value.voice);
  if (voice) return { problem: voice };
  return { ok: true, proposal: value as unknown as AssistantProposal };
}
