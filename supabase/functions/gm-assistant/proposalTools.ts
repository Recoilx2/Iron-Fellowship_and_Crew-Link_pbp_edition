/**
 * The GM assistant's proposal tool (ticket #407, spec #251): the
 * `propose_campaign_item` tool the model proposes a new campaign item
 * or an edit to an existing NPC with (#418), and checking each call
 * before it is shown anywhere — the shared shape check (an NPC's name
 * and voice, an edit's name and changed fields, or a text item's name
 * and optional long text — #408's locations, lore and notes) beside the
 * campaign's linked world, which the world kinds need to be created in
 * and an edit needs to find its NPC in.
 *
 * The shape check itself lives in the shared module
 * (`../shared/assistantProposals.ts`) the browser also imports, so the
 * server's verdict and the card's reading cannot drift. What stays
 * here is what needs the server: reading the campaign's world and the
 * edited NPC with the caller's JWT (row-level security stays the gate),
 * saving the checked proposal on the reply through PostgREST, and the
 * tool's definition and loop entry.
 *
 * Nothing here throws on a model's arguments: a call whose arguments
 * are empty, not JSON, not an object, refused by the shape check, or
 * proposed into a campaign with no linked world is an invalid proposal
 * naming its problem, because the model's arguments are never trusted.
 */
import type { GmAssistantEnv, UpstreamFetch } from "./env.ts";
import { UUID_PATTERN } from "../_shared/ai/caller.ts";
import { postgrest } from "../_shared/ai/postgrest.ts";
import type { ToolLoopTool } from "../_shared/ai/toolLoop.ts";
import type { UpstreamToolDefinition } from "../_shared/ai/upstream.ts";
import {
  checkAssistantProposal,
  NPC_EDIT_FIELDS,
  type AssistantNPCEditProposal,
  type AssistantProposal,
} from "../shared/assistantProposals.ts";
import { yjsBase64ToPlainText } from "./yjsText.ts";
import { PROPOSE_CAMPAIGN_ITEM_TOOL_NAME } from "./protocol.ts";

/** A checked `propose_campaign_item` call: pending when valid, else invalid. */
export type CheckedCampaignItemProposal =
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
    default:
      return "no world is linked to this campaign";
  }
}

/** The kinds created in (or read from) the campaign's linked world. */
const WORLD_KINDS: readonly string[] = ["npc", "npc-edit", "location", "lore"];

/**
 * Checks one `propose_campaign_item` call's arguments: the shared
 * shape check first, then the linked-world check for the kinds that
 * need a world (an NPC is created in the campaign's world, an edit
 * finds its NPC there). What the call carried rides along either way —
 * the parsed arguments, or the raw text when they were empty or not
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
  const kind = typeof parsed.kind === "string" ? parsed.kind : "";
  const checked = checkAssistantProposal(parsed);
  if ("problem" in checked) {
    return {
      state: "invalid",
      kind,
      proposal: parsed,
      problem: checked.problem,
    };
  }
  if (WORLD_KINDS.includes(checked.proposal.kind) && !worldId) {
    return {
      state: "invalid",
      kind,
      proposal: parsed,
      problem: noWorldProblem(checked.proposal.kind),
    };
  }
  return { state: "pending", kind, proposal: checked.proposal };
}

/**
 * The text of an NPC's two notes as their saved copies hold them: the
 * shared notes, then the GM-only ones. The saved copy can lag the note
 * server by up to its save delay (the Note document module writes it
 * down), so a current notes value read here may be that old — the same
 * read the read tools make.
 */
async function readNpcNotesText(
  env: GmAssistantEnv,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  worldId: string,
  npcId: string,
): Promise<{ publicText: string; gmText: string }> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `world_notes?npc_id=eq.${encodeURIComponent(npcId)}&world_id=eq.${encodeURIComponent(worldId)}&select=id,gm_only`,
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
): Promise<CheckedCampaignItemProposal> {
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
 * Checks one proposal call end to end (#418): the synchronous shape and
 * linked-world check, then — for an NPC edit — the asynchronous read
 * that resolves the NPC in the campaign's world. The caller awaits this
 * per call, in tool-call order.
 */
export async function checkProposalCall(
  env: GmAssistantEnv,
  callerToken: string,
  fetchImpl: UpstreamFetch,
  rawArguments: string,
  worldId: string | null,
): Promise<CheckedCampaignItemProposal> {
  const checked = checkProposalArguments(rawArguments, worldId);
  if (checked.state !== "pending") return checked;
  if (checked.proposal.kind !== "npc-edit" || !worldId) return checked;
  return resolveNPCEditProposal(env, callerToken, fetchImpl, worldId, checked);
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
    "NPC. The GM sees the proposal as a card and decides whether to " +
    "apply it; proposing changes nothing itself. Call once per item or " +
    "edit. New items: an npc (name and voice), a location (name, plus " +
    "an optional description shared with players and optional GM-only " +
    "details), a lore entry (name, plus optional text) or a campaign " +
    "note (name as its title, plus an optional body; GM-only unless " +
    "shared is true).",
  parameters: {
    type: "object",
    properties: {
      kind: {
        type: "string",
        enum: ["npc", "npc-edit", "location", "lore", "note"],
        description:
          "What the proposal is: a new npc, an npc-edit changing an " +
          "existing NPC of this campaign's world, a new location, a new " +
          "lore entry, or a new campaign note.",
      },
      name: {
        type: "string",
        description:
          "The item's name. Every proposal must have one. For an " +
          "npc-edit, the existing NPC's exact current name, used to find " +
          "them; to rename the NPC, put the new name in changes.name. " +
          "For a note, the note's title.",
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
          "Only for an npc-edit, and required there: the fields to " +
          "change, each with its new value. Any of name (rename), " +
          "pronouns, species, voice, rank, callsign, notes (the NPC's " +
          "notes shared with players, replaced whole) and gmNotes (the " +
          "NPC's GM-only notes, replaced whole). Leave a field out to " +
          "keep it unchanged.",
        properties: {
          name: { type: "string", description: "The NPC's new name." },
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
