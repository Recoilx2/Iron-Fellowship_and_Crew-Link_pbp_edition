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
 * - `location-edit`, `lore-edit` and `note-edit` (#419): the same edit
 *   shape for a location, a lore entry and a campaign note — `name`
 *   (the item's exact current name, a note's being its title, used to
 *   find it) and `changes` (the changed fields). A location's fields
 *   are `name`, `description` and `gmDetails`; a lore entry's are
 *   `name` and `text`; a note's are `name` (its title), `body` and
 *   `shared` (a boolean, the one non-text change). The server resolves
 *   the item in this campaign — a location or lore entry in its world,
 *   a note in the campaign itself — and enriches the saved payload
 *   with the item's id (`locationId`, `loreId`, `noteId`) and the
 *   changed fields' `current` values.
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
 * re-refused by a check that has moved on. The one exception is a field
 * the server owns (#422): a model's `auto` is dropped here, so only the
 * server's own mark, added after this check, can ever set one — otherwise
 * a reply could talk its proposal into applying without a click.
 *
 * Post drafts (#409) are not a campaign-item kind: the
 * `draft_channel_post` tool's payload is checked by
 * `checkAssistantPostDraft` below, and this check still refuses a
 * post-draft payload as an unknown kind, so the propose_campaign_item
 * tool cannot smuggle one through.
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
  | "note"
  | "location-edit"
  | "lore-edit"
  | "note-edit";

/**
 * The payload field the server's auto mark sets (#412, spec #251): with
 * the GM's approval mode on auto-apply, the server marks each world
 * proposal it saves and streams with `auto: true`, so the GM's browser
 * applies it without a click. One name for both sides of the wire, like
 * the shape check itself.
 */
export const ASSISTANT_PROPOSAL_AUTO_MARK = "auto";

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

/**
 * The fields a location edit may change (#419): the row's name and the
 * two long texts living in the location's note documents — `description`
 * (shared with players) and `gmDetails` (GM-only), each replaced whole.
 */
export const LOCATION_EDIT_FIELDS = ["name", "description", "gmDetails"] as const;

/** One field a location edit may change. */
export type AssistantLocationEditField = (typeof LOCATION_EDIT_FIELDS)[number];

/**
 * The fields a lore edit may change (#419): the row's name and the
 * entry's `text`, living in its note document, replaced whole.
 */
export const LORE_EDIT_FIELDS = ["name", "text"] as const;

/** One field a lore edit may change. */
export type AssistantLoreEditField = (typeof LORE_EDIT_FIELDS)[number];

/**
 * The fields a note edit may change (#419): the note's title (`name`),
 * its `body`, living in the note's document, replaced whole, and its
 * `shared` flag — the one boolean change among the edit kinds.
 */
export const NOTE_EDIT_FIELDS = ["name", "body", "shared"] as const;

/** One field a note edit may change. */
export type AssistantNoteEditField = (typeof NOTE_EDIT_FIELDS)[number];

/**
 * A proposed edit to an existing location (#419). `locationId` and
 * `current` are the server's enrichment, saved with the proposal once
 * the location is resolved in the campaign's world.
 */
export interface AssistantLocationEditProposal {
  kind: "location-edit";
  /** The location's exact current name, as the model named it. */
  name: string;
  /** The changed fields, new values. */
  changes: Partial<Record<AssistantLocationEditField, string>>;
  /** The location's id, resolved by the server's world-filtered read. */
  locationId?: string;
  /** The changed fields' current values, read when the proposal was checked. */
  current?: Partial<Record<AssistantLocationEditField, string>>;
}

/**
 * A proposed edit to an existing lore entry (#419). `loreId` and
 * `current` are the server's enrichment, saved with the proposal once
 * the entry is resolved in the campaign's world.
 */
export interface AssistantLoreEditProposal {
  kind: "lore-edit";
  /** The entry's exact current name, as the model named it. */
  name: string;
  /** The changed fields, new values. */
  changes: Partial<Record<AssistantLoreEditField, string>>;
  /** The entry's id, resolved by the server's world-filtered read. */
  loreId?: string;
  /** The changed fields' current values, read when the proposal was checked. */
  current?: Partial<Record<AssistantLoreEditField, string>>;
}

/**
 * A proposed edit to an existing campaign note (#419). `noteId` and
 * `current` are the server's enrichment, saved with the proposal once
 * the note is resolved in the campaign itself (a note needs no world).
 */
export interface AssistantNoteEditProposal {
  kind: "note-edit";
  /** The note's exact current title, as the model named it. */
  name: string;
  /** The changed fields, new values; `shared` is a boolean. */
  changes: {
    name?: string;
    body?: string;
    shared?: boolean;
  };
  /** The note's id, resolved by the server's campaign-filtered read. */
  noteId?: string;
  /** The changed fields' current values, read when the proposal was checked. */
  current?: {
    name?: string;
    body?: string;
    shared?: boolean;
  };
}

/** One checked GM assistant proposal: the item the model proposed. */
export type AssistantProposal =
  | AssistantNPCProposal
  | AssistantNPCEditProposal
  | AssistantLocationProposal
  | AssistantLoreProposal
  | AssistantNoteProposal
  | AssistantLocationEditProposal
  | AssistantLoreEditProposal
  | AssistantNoteEditProposal;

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

/**
 * The payload fields the server owns, which a model's arguments never set
 * (#412, #422): `auto` is the auto mark the server adds after this check
 * when the GM's approval mode is auto-apply. A model that writes one in
 * its own arguments would otherwise have its proposal applied without a
 * click in explicit mode — the default the spec promises — so the check
 * drops these fields from whatever it passes, and the server's own mark
 * (added afterwards) is the only way one is ever set.
 */
const SERVER_OWNED_PAYLOAD_FIELDS: readonly string[] = [
  ASSISTANT_PROPOSAL_AUTO_MARK,
];

/**
 * The payload without the fields the server owns, so a checked proposal
 * never carries a mark no server wrote. A payload that names none of them
 * is returned as it came. Exported for the server paths that keep a
 * refused call's raw arguments as its invalid payload (#989): those drop
 * a model's mark the same way, whatever the proposal's validity, so no
 * saved row or streamed event carries one no server wrote.
 */
export function withoutServerOwnedFields<T>(
  value: Record<string, unknown>,
): T {
  if (!SERVER_OWNED_PAYLOAD_FIELDS.some((field) => field in value)) {
    return value as T;
  }
  const copy: Record<string, unknown> = { ...value };
  for (const field of SERVER_OWNED_PAYLOAD_FIELDS) {
    delete copy[field];
  }
  return copy as T;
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
  return {
    ok: true,
    proposal: withoutServerOwnedFields<AssistantProposal>(value),
  };
}

/**
 * One edit kind's shape (#418, #419): the fields its `changes` may
 * name, the row fields among them (a blank value would be refused by
 * the app itself, so the check refuses it too — the long-text fields
 * may be blank, clearing the text), the boolean fields (a note's
 * `shared`), and the id field the server's enrichment carries.
 */
interface EditKindSpec {
  kind: "npc-edit" | "location-edit" | "lore-edit" | "note-edit";
  fields: readonly string[];
  rowFields: readonly string[];
  booleanFields: readonly string[];
  idField: string;
}

const EDIT_KIND_SPECS: readonly EditKindSpec[] = [
  {
    kind: "npc-edit",
    fields: NPC_EDIT_FIELDS,
    rowFields: NPC_EDIT_ROW_FIELDS,
    booleanFields: [],
    idField: "npcId",
  },
  {
    kind: "location-edit",
    fields: LOCATION_EDIT_FIELDS,
    rowFields: ["name"],
    booleanFields: [],
    idField: "locationId",
  },
  {
    kind: "lore-edit",
    fields: LORE_EDIT_FIELDS,
    rowFields: ["name"],
    booleanFields: [],
    idField: "loreId",
  },
  {
    kind: "note-edit",
    fields: NOTE_EDIT_FIELDS,
    rowFields: ["name"],
    booleanFields: ["shared"],
    idField: "noteId",
  },
];

/** The article a kind's problem messages read with ("an npc-edit", "a note-edit"). */
function articleFor(kind: string): string {
  return kind === "npc" || kind === "npc-edit" ? "an" : "a";
}

/**
 * The edit branch of the shape check (#418, #419): the name that finds
 * the item, the changed fields (at least one known field, each text —
 * or boolean for a boolean field — row fields non-blank), and the
 * server-enriched fields when present.
 */
function checkEditProposal(
  value: Record<string, unknown>,
  spec: EditKindSpec,
): AssistantProposalCheck {
  const kind = spec.kind;
  const article = articleFor(kind);
  const name = requiredTextProblem(kind, "name", value.name);
  if (name) return { problem: name };
  const changes = value.changes;
  if (!isRecord(changes)) {
    return { problem: `${article} ${kind} proposal must have changes` };
  }
  let known = 0;
  for (const field of spec.fields) {
    if (!(field in changes)) continue;
    const fieldValue = changes[field];
    if (spec.booleanFields.includes(field)) {
      if (typeof fieldValue !== "boolean") {
        return {
          problem: `${article} ${kind} proposal's ${field} change must be a boolean`,
        };
      }
      known += 1;
      continue;
    }
    if (!isText(fieldValue)) {
      return { problem: `${article} ${kind} proposal's ${field} change must be text` };
    }
    if (spec.rowFields.includes(field) && !fieldValue.trim()) {
      return {
        problem: `${article} ${kind} proposal's ${field} change must not be blank`,
      };
    }
    known += 1;
  }
  if (known === 0) {
    return { problem: `${article} ${kind} proposal must change at least one field` };
  }
  // The server-enriched fields, when present, must hold their shape: a
  // saved proposal the card and Apply read field for field.
  if (spec.idField in value) {
    const idValue = value[spec.idField];
    if (!isText(idValue) || !idValue.trim()) {
      return { problem: `${article} ${kind} proposal's ${spec.idField} must be text` };
    }
  }
  if ("current" in value) {
    if (!isRecord(value.current)) {
      return { problem: `${article} ${kind} proposal's current values must be an object` };
    }
    for (const [field, currentValue] of Object.entries(value.current)) {
      if (spec.booleanFields.includes(field)) {
        if (typeof currentValue !== "boolean") {
          return {
            problem: `${article} ${kind} proposal's current ${field} must be a boolean`,
          };
        }
        continue;
      }
      if (!isText(currentValue)) {
        return {
          problem: `${article} ${kind} proposal's current ${field} must be text`,
        };
      }
    }
  }
  return {
    ok: true,
    proposal: withoutServerOwnedFields<AssistantProposal>(value),
  };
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
    kind !== "note" &&
    kind !== "location-edit" &&
    kind !== "lore-edit" &&
    kind !== "note-edit"
  ) {
    return { problem: `unknown proposal kind ${String(kind)}` };
  }
  const editSpec = EDIT_KIND_SPECS.find((spec) => spec.kind === kind);
  if (editSpec) {
    return checkEditProposal(value, editSpec);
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
  return {
    ok: true,
    proposal: withoutServerOwnedFields<AssistantProposal>(value),
  };
}

// -- Post drafts (#409) ------------------------------------------------------

/**
 * A drafted post for one of the campaign's channels (#409): the
 * `draft_channel_post` tool's payload. `channel` is the channel's exact
 * name in this campaign, as the model named it; `text` is the drafted
 * post. `channelId` is the server's enrichment, saved with the draft
 * once the channel is resolved in this campaign — the id Send to
 * composer fills. The assistant never posts: the draft only ever
 * reaches a channel's composer through the GM's own click.
 */
export interface AssistantPostDraftProposal {
  kind: "post-draft";
  /** The channel's exact name in this campaign, as the model named it. */
  channel: string;
  /** The drafted post text. */
  text: string;
  /** The channel's id, resolved by the server's campaign-filtered read. */
  channelId?: string;
}

/** The post-draft shape check's verdict: sound, or the first problem named. */
export type AssistantPostDraftCheck =
  | { ok: true; proposal: AssistantPostDraftProposal }
  | { problem: string };

/**
 * Checks one drafted post's shape (#409): an object of kind
 * "post-draft" naming a channel (non-blank text) with its text
 * (non-blank text), plus the server-enriched channel id when present.
 * A draft is not a campaign-item kind, so `checkAssistantProposal`
 * still refuses it — the propose_campaign_item tool cannot smuggle one
 * through. Nothing here throws: a non-object, a wrong kind, a missing
 * or blank channel or text, and a channel id of the wrong shape are
 * refusals naming the problem, because the server side checks a
 * model's tool-call arguments, which are never trusted.
 */
export function checkAssistantPostDraft(
  value: unknown,
): AssistantPostDraftCheck {
  if (!isRecord(value)) {
    return { problem: "a post draft must be an object" };
  }
  if (value.kind !== "post-draft") {
    return { problem: `unknown post draft kind ${String(value.kind)}` };
  }
  if (!isText(value.channel) || !value.channel.trim()) {
    return { problem: "a post draft must name a channel" };
  }
  if (!isText(value.text) || !value.text.trim()) {
    return { problem: "a post draft must have text" };
  }
  if ("channelId" in value) {
    const channelId = value.channelId;
    if (!isText(channelId) || !channelId.trim()) {
      return { problem: "a post draft's channelId must be text" };
    }
  }
  return {
    ok: true,
    proposal: withoutServerOwnedFields<AssistantPostDraftProposal>(value),
  };
}
