/**
 * The GM assistant's proposal tool (ticket #407, spec #251): the
 * `propose_campaign_item` tool the model proposes a new campaign item
 * or an edit to an existing item with (#418's NPC edits, #419's
 * location, lore and note edits), and checking each call before it is
 * shown anywhere — the shared shape check (an NPC's name and voice, an
 * edit's name and changed fields, or a text item's name and optional
 * long text — #408's locations, lore and notes) beside the campaign's
 * linked world, which the world kinds need to be created in and an edit
 * needs to find its item in (a note edit reads the campaign's own
 * notes, which need no world).
 *
 * The shape check itself lives in the shared module
 * (`../shared/assistantProposals.ts`) the browser also imports, so the
 * server's verdict and the card's reading cannot drift. What stays
 * here is what needs the server: reading the campaign's world and the
 * edited item with the caller's JWT (row-level security stays the
 * gate), saving the checked proposal on the reply through PostgREST,
 * and the tool's definition and loop entry. An edit's item is read
 * filtered by this campaign — its world for an NPC, location or lore
 * entry, the campaign itself for a note.
 *
 * Nothing here throws on a model's arguments: a call whose arguments
 * are empty, not JSON, not an object, refused by the shape check, or
 * proposed into a campaign with no linked world is an invalid proposal
 * naming its problem, because the model's arguments are never trusted.
 *
 * The same module also holds the post-draft tool (#409):
 * `draft_channel_post` drafts a post for one of this campaign's
 * channels. Its call is checked with the shared post-draft shape check
 * beside a read of the channel filtered by this campaign and the exact
 * name — a channel outside this campaign, including one in another
 * campaign the same GM runs, reads as not found and the draft is saved
 * invalid with the problem — and saved on the reply through the same
 * proposal table as kind "post-draft", enriched with the channel's id.
 * Nothing in the draft path writes a chat post: the draft only reaches
 * a channel's composer through the GM's own click.
 */
import type { GmAssistantEnv, UpstreamFetch } from "./env.ts";
import { UUID_PATTERN } from "../_shared/ai/caller.ts";
import { postgrest } from "../_shared/ai/postgrest.ts";
import type { ToolLoopTool } from "../_shared/ai/toolLoop.ts";
import type { UpstreamToolDefinition } from "../_shared/ai/upstream.ts";
import {
  checkAssistantPostDraft,
  checkAssistantProposal,
  NPC_EDIT_FIELDS,
  withoutServerOwnedFields,
  type AssistantLocationEditProposal,
  type AssistantLoreEditProposal,
  type AssistantNoteEditProposal,
  type AssistantNPCEditProposal,
  type AssistantPostDraftProposal,
  type AssistantProposal,
} from "../shared/assistantProposals.ts";
import { yjsBase64ToPlainText } from "./yjsText.ts";
import {
  DRAFT_CHANNEL_POST_TOOL_NAME,
  PROPOSE_CAMPAIGN_ITEM_TOOL_NAME,
} from "./protocol.ts";

/**
 * A checked proposal or draft call: pending when valid, else invalid
 * naming its problem. A pending payload is a campaign-item proposal or
 * a post draft (#409); an invalid one keeps whatever the refused call
 * carried beside the problem.
 */
export type CheckedProposal =
  | {
      state: "pending";
      kind: string;
      proposal: AssistantProposal | AssistantPostDraftProposal;
    }
  | {
      state: "invalid";
      kind: string;
      proposal: unknown;
      problem: string;
    };

/**
 * A checked `propose_campaign_item` call specifically: the campaign-item
 * path never produces a post draft, so its pending payload stays the
 * narrower campaign-item union the edit resolvers read.
 */
type CheckedCampaignItemProposal =
  | { state: "pending"; kind: string; proposal: AssistantProposal }
  | {
      state: "invalid";
      kind: string;
      proposal: unknown;
      problem: string;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The problem a campaign with no linked world gives a world item. */
export const NO_WORLD_PROBLEM =
  "no world is linked to this campaign, so a new NPC has nowhere to be created";

/** The problem a campaign with no linked world gives an NPC edit (#418). */
export const NO_WORLD_EDIT_PROBLEM =
  "no world is linked to this campaign, so its NPCs cannot be read";

/**
 * The problem a campaign with no linked world gives one proposal kind
 * (#408): a location and a lore entry are created in the campaign's
 * world, so they have nowhere to go without one; a campaign note does
 * not need a world at all.
 */
export function noWorldProblem(kind: string): string {
  switch (kind) {
    case "npc":
      return NO_WORLD_PROBLEM;
    case "npc-edit":
      return NO_WORLD_EDIT_PROBLEM;
    case "location":
      return "no world is linked to this campaign, so a new location has nowhere to be created";
    case "lore":
      return "no world is linked to this campaign, so a new lore entry has nowhere to be created";
    case "location-edit":
      return "no world is linked to this campaign, so its locations cannot be read";
    case "lore-edit":
      return "no world is linked to this campaign, so its lore entries cannot be read";
    default:
      return "no world is linked to this campaign";
  }
}

/** The kinds created in (or read from) the campaign's linked world. */
const WORLD_KINDS: readonly string[] = [
  "npc",
  "npc-edit",
  "location",
  "lore",
  "location-edit",
  "lore-edit",
];

/**
 * Checks one `propose_campaign_item` call's arguments: the shared
 * shape check first, then the linked-world check for the kinds that
 * need a world (an NPC is created in the campaign's world, an edit
 * finds its NPC there). What the call carried rides along either way —
 * for an object call, the parsed arguments with any server-owned
 * fields stripped first, or the raw text when they were empty or not
 * JSON — so an invalid proposal keeps what was refused beside the
 * problem its check named.
 *
 * `worldId` is the campaign's linked world id, or null when it has
 * none; the caller reads it once per turn.
 */
export function checkProposalArguments(
  rawArguments: string,
  worldId: string | null,
): CheckedCampaignItemProposal {
  if (!rawArguments.trim()) {
    return {
      state: "invalid",
      kind: "",
      proposal: rawArguments,
      problem: "the propose_campaign_item tool call had no arguments",
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArguments);
  } catch {
    return {
      state: "invalid",
      kind: "",
      proposal: rawArguments,
      problem: "the propose_campaign_item tool call arguments were not valid JSON",
    };
  }
  if (!isRecord(parsed)) {
    return {
      state: "invalid",
      kind: "",
      proposal: parsed,
      problem: "the propose_campaign_item tool call arguments must be an object",
    };
  }
  // A model-written server-owned field (the auto mark) is dropped
  // before anything is kept: an invalid proposal's payload is the raw
  // parsed arguments saved and streamed as they came, so leaving the
  // mark there would store and show a flag no server wrote (#989). The
  // shape check drops it on the valid path too; stripped here it is
  // gone on both.
  const cleaned = withoutServerOwnedFields<Record<string, unknown>>(parsed);
  const kind = typeof cleaned.kind === "string" ? cleaned.kind : "";
  const checked = checkAssistantProposal(cleaned);
  if ("problem" in checked) {
    return {
      state: "invalid",
      kind,
      proposal: cleaned,
      problem: checked.problem,
    };
  }
  if (WORLD_KINDS.includes(checked.proposal.kind) && !worldId) {
    return {
      state: "invalid",
      kind,
      proposal: cleaned,
      problem: noWorldProblem(checked.proposal.kind),
    };
  }
  return { state: "pending", kind, proposal: checked.proposal };
}

/**
 * The text of a world item's two notes as their saved copies hold
 * them: the shared notes, then the GM-only ones. The saved copy can
 * lag the note server by up to its save delay (the Note document module
 * writes it down), so a current notes value read here may be that old —
 * the same read the read tools make.
 */
async function readWorldItemNotesText(
  env: GmAssistantEnv,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  worldId: string,
  column: "npc_id" | "location_id" | "lore_id",
  itemId: string,
): Promise<{ publicText: string; gmText: string }> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `world_notes?${column}=eq.${encodeURIComponent(itemId)}&world_id=eq.${encodeURIComponent(worldId)}&select=id,gm_only`,
    fetchImpl,
  );
  let publicText = "";
  let gmText = "";
  if (status !== 200) return { publicText, gmText };
  for (const note of rows) {
    if (typeof note.id !== "string") continue;
    const contents = await postgrest(
      env,
      callerToken,
      `world_note_contents?note_id=eq.${encodeURIComponent(note.id)}&select=content`,
      fetchImpl,
    );
    const content = contents.rows[0]?.content;
    const text =
      contents.status === 200
        ? yjsBase64ToPlainText(typeof content === "string" ? content : null)
        : "";
    if (note.gm_only === true) {
      gmText = gmText ? `${gmText}\n${text}` : text;
    } else {
      publicText = publicText ? `${publicText}\n${text}` : text;
    }
  }
  return { publicText, gmText };
}

/** The text of an NPC's two notes (the NPC edit's current values, #418). */
async function readNpcNotesText(
  env: GmAssistantEnv,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  worldId: string,
  npcId: string,
): Promise<{ publicText: string; gmText: string }> {
  return readWorldItemNotesText(env, callerToken, fetchImpl, worldId, "npc_id", npcId);
}

/**
 * Resolves one shape-valid NPC edit against the campaign's world
 * (#418): the NPC is read filtered by that world and the exact name,
 * with the caller's JWT, so an NPC outside this campaign's world —
 * including one in another campaign the same GM runs — reads as not
 * found and the proposal is saved invalid with the problem. A found
 * NPC's proposal comes back pending, enriched with the NPC's id and
 * the changed fields' current values, so the card can preview old
 * beside new and Apply can update the right NPC. A read that fails or
 * names several NPCs fails closed as invalid: a proposal is never
 * saved pending on an NPC the server could not read.
 */
async function resolveNPCEditProposal(
  env: GmAssistantEnv,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  worldId: string,
  checked: { kind: string; proposal: AssistantProposal },
): Promise<CheckedProposal> {
  const edit = checked.proposal as AssistantNPCEditProposal;
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `world_npcs?world_id=eq.${encodeURIComponent(worldId)}&name=eq.${encodeURIComponent(edit.name)}&select=id,name,pronouns,species,voice,rank,callsign`,
    fetchImpl,
  );
  if (status !== 200) {
    return {
      state: "invalid",
      kind: checked.kind,
      proposal: edit,
      problem: "the NPC lookup in this campaign's world failed",
    };
  }
  if (rows.length === 0) {
    return {
      state: "invalid",
      kind: checked.kind,
      proposal: edit,
      problem: `an NPC named "${edit.name}" was not found in this campaign's world`,
    };
  }
  if (rows.length > 1) {
    return {
      state: "invalid",
      kind: checked.kind,
      proposal: edit,
      problem: `several NPCs named "${edit.name}" are in this campaign's world, so the edit is ambiguous`,
    };
  }
  const row = rows[0] as Record<string, unknown>;
  const npcId = typeof row.id === "string" ? row.id : "";
  const current: Record<string, string> = {};
  for (const field of NPC_EDIT_FIELDS) {
    if (!(field in edit.changes)) continue;
    if (field === "notes" || field === "gmNotes") continue;
    const value = row[field];
    current[field] = typeof value === "string" ? value : "";
  }
  if ("notes" in edit.changes || "gmNotes" in edit.changes) {
    const notes = await readNpcNotesText(env, callerToken, fetchImpl, worldId, npcId);
    if ("notes" in edit.changes) current.notes = notes.publicText;
    if ("gmNotes" in edit.changes) current.gmNotes = notes.gmText;
  }
  const enriched: AssistantNPCEditProposal = { ...edit, npcId, current };
  return { state: "pending", kind: checked.kind, proposal: enriched };
}

/**
 * One world-item edit kind's resolution spec (#419): the table and
 * note column the item lives in, the id field the enrichment carries,
 * and which changed fields read their current value from which note.
 */
interface WorldItemEditSpec {
  table: "world_locations" | "world_lore";
  noteColumn: "location_id" | "lore_id";
  idField: "locationId" | "loreId";
  /** The item as its problem messages name it ("a location", "a lore entry"). */
  itemName: string;
  itemNamePlural: string;
  noteFields: ReadonlyArray<{ field: string; note: "public" | "gm" }>;
}

const LOCATION_EDIT_SPEC: WorldItemEditSpec = {
  table: "world_locations",
  noteColumn: "location_id",
  idField: "locationId",
  itemName: "location",
  itemNamePlural: "locations",
  noteFields: [
    { field: "description", note: "public" },
    { field: "gmDetails", note: "gm" },
  ],
};

const LORE_EDIT_SPEC: WorldItemEditSpec = {
  table: "world_lore",
  noteColumn: "lore_id",
  idField: "loreId",
  itemName: "lore entry",
  itemNamePlural: "lore entries",
  noteFields: [{ field: "text", note: "public" }],
};

/**
 * Resolves one shape-valid location or lore edit against the
 * campaign's world (#419): the item is read filtered by that world and
 * the exact name, with the caller's JWT, so an item outside this
 * campaign's world — including one in another campaign the same GM
 * runs — reads as not found and the proposal is saved invalid with the
 * problem. A found item's proposal comes back pending, enriched with
 * the item's id and the changed fields' current values (the row's name
 * and the notes' saved text), so the card can preview old beside new
 * and Apply can update the right item. A read that fails or names
 * several items fails closed as invalid.
 */
async function resolveWorldItemEditProposal(
  env: GmAssistantEnv,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  worldId: string,
  checked: { kind: string; proposal: AssistantProposal },
  spec: WorldItemEditSpec,
): Promise<CheckedProposal> {
  const edit = checked.proposal as AssistantLocationEditProposal | AssistantLoreEditProposal;
  const changes = edit.changes as Record<string, unknown>;
  const invalid = (problem: string): CheckedProposal => ({
    state: "invalid",
    kind: checked.kind,
    proposal: edit,
    problem,
  });
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `${spec.table}?world_id=eq.${encodeURIComponent(worldId)}&name=eq.${encodeURIComponent(edit.name)}&select=id,name`,
    fetchImpl,
  );
  if (status !== 200) {
    return invalid(`the ${spec.itemName} lookup in this campaign's world failed`);
  }
  if (rows.length === 0) {
    return invalid(
      `a ${spec.itemName} named "${edit.name}" was not found in this campaign's world`,
    );
  }
  if (rows.length > 1) {
    return invalid(
      `several ${spec.itemNamePlural} named "${edit.name}" are in this campaign's world, so the edit is ambiguous`,
    );
  }
  const row = rows[0] as Record<string, unknown>;
  const itemId = typeof row.id === "string" ? row.id : "";
  const current: Record<string, string> = {};
  if ("name" in changes) {
    current.name = typeof row.name === "string" ? row.name : "";
  }
  const noteFields = spec.noteFields.filter(({ field }) => field in changes);
  if (noteFields.length > 0) {
    const notes = await readWorldItemNotesText(
      env,
      callerToken,
      fetchImpl,
      worldId,
      spec.noteColumn,
      itemId,
    );
    for (const { field, note } of noteFields) {
      current[field] = note === "gm" ? notes.gmText : notes.publicText;
    }
  }
  const enriched = { ...edit, [spec.idField]: itemId, current };
  return { state: "pending", kind: checked.kind, proposal: enriched };
}

/**
 * Resolves one shape-valid note edit against the campaign itself
 * (#419): the note is read filtered by this campaign and the exact
 * title, with the caller's JWT, so a note outside this campaign —
 * including one in another campaign the same GM runs — reads as not
 * found and the proposal is saved invalid with the problem. A found
 * note's proposal comes back pending, enriched with the note's id and
 * the changed fields' current values (the row's title and shared flag,
 * the body's saved text). A campaign note needs no linked world. A
 * read that fails or names several notes fails closed as invalid.
 */
async function resolveNoteEditProposal(
  env: GmAssistantEnv,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  campaignId: string,
  checked: { kind: string; proposal: AssistantProposal },
): Promise<CheckedProposal> {
  const edit = checked.proposal as AssistantNoteEditProposal;
  const invalid = (problem: string): CheckedProposal => ({
    state: "invalid",
    kind: checked.kind,
    proposal: edit,
    problem,
  });
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `campaign_notes?campaign_id=eq.${encodeURIComponent(campaignId)}&title=eq.${encodeURIComponent(edit.name)}&select=id,title,shared`,
    fetchImpl,
  );
  if (status !== 200) {
    return invalid("the note lookup in this campaign failed");
  }
  if (rows.length === 0) {
    return invalid(`a note titled "${edit.name}" was not found in this campaign`);
  }
  if (rows.length > 1) {
    return invalid(
      `several notes titled "${edit.name}" are in this campaign, so the edit is ambiguous`,
    );
  }
  const row = rows[0] as Record<string, unknown>;
  const noteId = typeof row.id === "string" ? row.id : "";
  const current: { name?: string; body?: string; shared?: boolean } = {};
  if ("name" in edit.changes) {
    current.name = typeof row.title === "string" ? row.title : "";
  }
  if ("shared" in edit.changes) {
    current.shared = row.shared === true;
  }
  if ("body" in edit.changes) {
    const contents = await postgrest(
      env,
      callerToken,
      `campaign_note_contents?note_id=eq.${encodeURIComponent(noteId)}&select=content`,
      fetchImpl,
    );
    const content = contents.rows[0]?.content;
    current.body =
      contents.status === 200
        ? yjsBase64ToPlainText(typeof content === "string" ? content : null)
        : "";
  }
  const enriched: AssistantNoteEditProposal = { ...edit, noteId, current };
  return { state: "pending", kind: checked.kind, proposal: enriched };
}

/**
 * Checks one proposal call end to end (#418, #419): the synchronous
 * shape and linked-world check, then — for an edit — the asynchronous
 * read that resolves the item in this campaign (its world for an NPC,
 * location or lore entry, the campaign itself for a note). The caller
 * awaits this per call, in tool-call order.
 */
export async function checkProposalCall(
  env: GmAssistantEnv,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  rawArguments: string,
  worldId: string | null,
  campaignId: string,
): Promise<CheckedProposal> {
  const checked = checkProposalArguments(rawArguments, worldId);
  if (checked.state !== "pending") return checked;
  const kind = checked.proposal.kind;
  if (kind === "npc-edit" && worldId) {
    return resolveNPCEditProposal(env, callerToken, fetchImpl, worldId, checked);
  }
  if (kind === "location-edit" && worldId) {
    return resolveWorldItemEditProposal(
      env,
      callerToken,
      fetchImpl,
      worldId,
      checked,
      LOCATION_EDIT_SPEC,
    );
  }
  if (kind === "lore-edit" && worldId) {
    return resolveWorldItemEditProposal(
      env,
      callerToken,
      fetchImpl,
      worldId,
      checked,
      LORE_EDIT_SPEC,
    );
  }
  if (kind === "note-edit" && campaignId) {
    return resolveNoteEditProposal(env, callerToken, fetchImpl, campaignId, checked);
  }
  return checked;
}

/**
 * Checks one `draft_channel_post` call end to end (#409): the shared
 * post-draft shape check, then the read that resolves the named
 * channel in this campaign — filtered by this campaign and the exact
 * name, with the caller's JWT, so a channel outside this campaign —
 * including one in another campaign the same GM runs — reads as not
 * found and the draft is saved invalid with the problem. A found
 * channel's draft comes back pending, enriched with the channel's id,
 * so the card can name the channel and Send to composer can fill that
 * channel's composer. A read that fails or names several channels
 * fails closed as invalid: a draft is never saved pending on a channel
 * the server could not read. Nothing here writes a chat post.
 */
export async function checkPostDraftCall(
  env: GmAssistantEnv,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  rawArguments: string,
  campaignId: string,
): Promise<CheckedProposal> {
  const kind = "post-draft";
  const invalid = (proposal: unknown, problem: string): CheckedProposal => ({
    state: "invalid",
    kind,
    proposal,
    problem,
  });
  if (!rawArguments.trim()) {
    return invalid(rawArguments, "the draft_channel_post tool call had no arguments");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawArguments);
  } catch {
    return invalid(rawArguments, "the draft_channel_post tool call arguments were not valid JSON");
  }
  if (!isRecord(parsed)) {
    return invalid(parsed, "the draft_channel_post tool call arguments must be an object");
  }
  // As on the campaign-item path (#989), a model-written server-owned
  // field is dropped before anything is kept, so a refused draft's
  // saved and streamed payload never carries a forged auto mark.
  const cleaned = withoutServerOwnedFields<Record<string, unknown>>(parsed);
  // The tool's name carries the kind; the payload saved and read back
  // carries it too, so the card reads a saved draft field for field
  // through the same shared check.
  const payload = { ...cleaned, kind };
  const checked = checkAssistantPostDraft(payload);
  if ("problem" in checked) {
    return invalid(cleaned, checked.problem);
  }
  const draft = checked.proposal;
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `chat_channels?campaign_id=eq.${encodeURIComponent(campaignId)}&name=eq.${encodeURIComponent(draft.channel)}&select=id,name`,
    fetchImpl,
  );
  if (status !== 200) {
    return invalid(cleaned, "the channel lookup in this campaign failed");
  }
  if (rows.length === 0) {
    return invalid(
      cleaned,
      `a channel named "${draft.channel}" was not found in this campaign`,
    );
  }
  if (rows.length > 1) {
    return invalid(
      cleaned,
      `several channels named "${draft.channel}" are in this campaign, so the draft is ambiguous`,
    );
  }
  const row = rows[0] as Record<string, unknown>;
  const channelId = typeof row.id === "string" ? row.id : "";
  const enriched: AssistantPostDraftProposal = { ...draft, channelId };
  return { state: "pending", kind, proposal: enriched };
}

/**
 * The campaign's linked world id, read with the caller's JWT, or null
 * when the campaign has none (or the read fails closed). Every read
 * carries the caller's token, so row-level security stays the only
 * gate.
 */
export async function readCampaignWorldId(
  env: GmAssistantEnv,
  callerToken: string,
  campaignId: string,
  fetchImpl: UpstreamFetch,
): Promise<string | null> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `campaigns?id=eq.${encodeURIComponent(campaignId)}&select=world_id`,
    fetchImpl,
  );
  if (status !== 200) return null;
  const worldId = rows[0]?.world_id;
  return typeof worldId === "string" && UUID_PATTERN.test(worldId)
    ? worldId
    : null;
}

/**
 * The `propose_campaign_item` tool offered to the model: one call
 * proposes one item or one edit, its arguments the item or the edit
 * itself. The description carries the shared shape's naming (kind,
 * name, voice, changes, description, gmDetails, text, body, shared)
 * because the model sees nothing else of it; the server re-checks every
 * argument regardless. Later kinds extend the kind enum and the fields
 * here.
 */
export const PROPOSE_CAMPAIGN_ITEM_TOOL: UpstreamToolDefinition = {
  name: PROPOSE_CAMPAIGN_ITEM_TOOL_NAME,
  description:
    "Propose one new item for the campaign, or one edit to an existing " +
    "item. The GM sees the proposal as a card and decides whether to " +
    "apply it; proposing changes nothing itself. Call once per item or " +
    "edit. New items: an npc (name and voice), a location (name, plus " +
    "an optional description shared with players and optional GM-only " +
    "details), a lore entry (name, plus optional text) or a campaign " +
    "note (name as its title, plus an optional body; GM-only unless " +
    "shared is true). Edits: an npc-edit, location-edit, lore-edit or " +
    "note-edit naming the existing item's exact current name (a note's " +
    "title) and the changed fields under changes.",
  parameters: {
    type: "object",
    properties: {
      kind: {
        type: "string",
        enum: [
          "npc",
          "npc-edit",
          "location",
          "lore",
          "note",
          "location-edit",
          "lore-edit",
          "note-edit",
        ],
        description:
          "What the proposal is: a new npc, an npc-edit changing an " +
          "existing NPC of this campaign's world, a new location, a new " +
          "lore entry, a new campaign note, or a location-edit, " +
          "lore-edit or note-edit changing an existing location, lore " +
          "entry or campaign note of this campaign.",
      },
      name: {
        type: "string",
        description:
          "The item's name. Every proposal must have one. For an edit " +
          "(npc-edit, location-edit, lore-edit, note-edit), the existing " +
          "item's exact current name — a note's current title — used to " +
          "find it; to rename the item, put the new name in changes.name. " +
          "For a new note, the note's title.",
      },
      voice: {
        type: "string",
        description:
          "Only for a new npc, and required there: how they talk — their " +
          "voice, in a phrase or a few sentences.",
      },
      description: {
        type: "string",
        description:
          "Only for a new location: its description, shared with " +
          "players.",
      },
      gmDetails: {
        type: "string",
        description:
          "Only for a new location: GM-only details about it, hidden " +
          "from players.",
      },
      text: {
        type: "string",
        description: "Only for a new lore entry: its text.",
      },
      body: {
        type: "string",
        description: "Only for a new campaign note: the note's body.",
      },
      shared: {
        type: "boolean",
        description:
          "Only for a new campaign note: true to share the note with " +
          "players. Absent, the note is GM-only.",
      },
      changes: {
        type: "object",
        description:
          "Only for an edit (npc-edit, location-edit, lore-edit, " +
          "note-edit), and required there: the fields to change, each " +
          "with its new value. Leave a field out to keep it unchanged. " +
          "An npc-edit changes any of name (rename), pronouns, species, " +
          "voice, rank, callsign, notes (the NPC's notes shared with " +
          "players, replaced whole) and gmNotes (the NPC's GM-only " +
          "notes, replaced whole). A location-edit changes any of name, " +
          "description (shared with players, replaced whole) and " +
          "gmDetails (GM-only, replaced whole). A lore-edit changes any " +
          "of name and text (replaced whole). A note-edit changes any of " +
          "name (the note's title), body (replaced whole) and shared " +
          "(true to share the note with players, false to make it " +
          "GM-only).",
        properties: {
          name: { type: "string", description: "The item's new name (a note's new title)." },
          pronouns: { type: "string", description: "The NPC's new pronouns." },
          species: { type: "string", description: "The NPC's new species." },
          voice: {
            type: "string",
            description: "How the NPC now talks.",
          },
          rank: { type: "string", description: "The NPC's new rank." },
          callsign: { type: "string", description: "The NPC's new callsign." },
          notes: {
            type: "string",
            description:
              "The NPC's notes shared with players, replaced whole.",
          },
          gmNotes: {
            type: "string",
            description: "The NPC's GM-only notes, replaced whole.",
          },
          description: {
            type: "string",
            description:
              "The location's description, shared with players, replaced whole.",
          },
          gmDetails: {
            type: "string",
            description:
              "The location's GM-only details, replaced whole.",
          },
          text: {
            type: "string",
            description: "The lore entry's text, replaced whole.",
          },
          body: {
            type: "string",
            description: "The note's body, replaced whole.",
          },
          shared: {
            type: "boolean",
            description:
              "The note's shared flag: true to share it with players, false to make it GM-only.",
          },
        },
      },
    },
    required: ["kind", "name"],
  },
};

/**
 * The proposal tool's entry for the shared tool loop. It never
 * continues the loop: a proposal is saved and streamed when the reply
 * finishes, not answered to the model mid-turn. If the model calls it
 * beside a read tool in one step, the loop still runs it and sends
 * this result back with the read's.
 */
export function proposeCampaignItemLoopTool(): ToolLoopTool {
  return {
    name: PROPOSE_CAMPAIGN_ITEM_TOOL_NAME,
    continuesLoop: false,
    run: async () =>
      JSON.stringify({
        proposal: "Recorded for the GM to apply or dismiss.",
      }),
  };
}

/**
 * The `draft_channel_post` tool offered to the model (#409): one call
 * drafts one post for one of this campaign's channels, naming the
 * channel exactly as the read tools list it and carrying the post
 * text. The description says what the tool does not do — post — because
 * the model sees nothing else of the GM's card: the GM sends the draft
 * to the channel's composer themselves, and drafting changes nothing
 * in the chat.
 */
export const DRAFT_CHANNEL_POST_TOOL: UpstreamToolDefinition = {
  name: DRAFT_CHANNEL_POST_TOOL_NAME,
  description:
    "Draft a post for one of this campaign's channels. The GM sees the " +
    "draft as a card and sends it to that channel's composer " +
    "themselves; drafting never posts to the chat and changes nothing " +
    "else. Name the channel exactly as get_recent_posts lists it, and " +
    "put the post's text in text. Call once per drafted post.",
  parameters: {
    type: "object",
    properties: {
      channel: {
        type: "string",
        description:
          "The channel's exact name in this campaign, as get_recent_posts lists it.",
      },
      text: {
        type: "string",
        description: "The drafted post's text.",
      },
    },
    required: ["channel", "text"],
  },
};

/**
 * The draft tool's entry for the shared tool loop, the same shape as
 * the proposal tool's: it never continues the loop, because a draft is
 * saved and streamed when the reply finishes, not answered to the
 * model mid-turn.
 */
export function draftChannelPostLoopTool(): ToolLoopTool {
  return {
    name: DRAFT_CHANNEL_POST_TOOL_NAME,
    continuesLoop: false,
    run: async () =>
      JSON.stringify({
        draft: "Recorded for the GM to send to the composer or dismiss.",
      }),
  };
}

/**
 * The short line a reply that holds proposals but no text is saved
 * with, so its proposals have a reply to belong to (ticket #407):
 * "Proposed 1 change", "Proposed 2 changes".
 */
export function proposedChangesLine(count: number): string {
  return count === 1 ? "Proposed 1 change" : `Proposed ${count} changes`;
}

/**
 * Saves one checked proposal on the reply, through PostgREST with the
 * caller's JWT, and returns its id — or null when the save failed.
 * The table's access rules admit only the conversation's owner, so a
 * refused save reads the same as any other failed write.
 */
export async function insertProposal(
  env: GmAssistantEnv,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  row: {
    messageId: string;
    kind: string;
    proposal: unknown;
    state: "pending" | "invalid";
    problem: string | null;
  },
): Promise<string | null> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    "assistant_proposals?select=id",
    fetchImpl,
    {
      method: "POST",
      prefer: "return=representation",
      body: {
        message_id: row.messageId,
        kind: row.kind,
        proposal: row.proposal,
        state: row.state,
        problem: row.problem,
        applied_automatically: false,
      },
    },
  );
  if (status !== 200 && status !== 201) return null;
  const id = rows[0]?.id;
  return typeof id === "string" ? id : null;
}
