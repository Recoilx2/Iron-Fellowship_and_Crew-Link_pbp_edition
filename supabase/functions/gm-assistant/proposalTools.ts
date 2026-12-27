/**
 * The GM assistant's proposal tool (ticket #407, spec #251): the
 * `propose_campaign_item` tool the model proposes a new campaign item
 * with, and checking each call before it is shown anywhere — the
 * shared shape check (an NPC's name and voice) beside the campaign's
 * linked world, which a new NPC needs to be created in.
 *
 * The shape check itself lives in the shared module
 * (`../shared/assistantProposals.ts`) the browser also imports, so the
 * server's verdict and the card's reading cannot drift. What stays
 * here is what needs the server: reading the campaign's world with the
 * caller's JWT (row-level security stays the gate), saving the checked
 * proposal on the reply through PostgREST, and the tool's definition
 * and loop entry.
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
  type AssistantProposal,
} from "../shared/assistantProposals.ts";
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

/**
 * Checks one `propose_campaign_item` call's arguments: the shared
 * shape check first, then the linked-world check for the kinds that
 * need a world (an NPC is created in the campaign's world). What the
 * call carried rides along either way — the parsed arguments, or the
 * raw text when they were empty or not JSON — so an invalid proposal
 * keeps what was refused beside the problem its check named.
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
  if (checked.proposal.kind === "npc" && !worldId) {
    return {
      state: "invalid",
      kind,
      proposal: parsed,
      problem: NO_WORLD_PROBLEM,
    };
  }
  return { state: "pending", kind, proposal: checked.proposal };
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
 * proposes one item, its arguments the item itself. The description
 * carries the shared shape's naming (kind, name, voice) because the
 * model sees nothing else of it; the server re-checks every argument
 * regardless. Later kinds extend the kind enum and the fields here.
 */
export const PROPOSE_CAMPAIGN_ITEM_TOOL: UpstreamToolDefinition = {
  name: PROPOSE_CAMPAIGN_ITEM_TOOL_NAME,
  description:
    "Propose one new item for the campaign. The GM sees the proposal " +
    "as a card and decides whether to apply it; proposing an item " +
    "changes nothing itself. Call once per item.",
  parameters: {
    type: "object",
    properties: {
      kind: {
        type: "string",
        enum: ["npc"],
        description: "What the item is: an npc.",
      },
      name: {
        type: "string",
        description: "The item's name. Every item must have one.",
      },
      voice: {
        type: "string",
        description:
          "Only for an npc, and required there: how they talk — their " +
          "voice, in a phrase or a few sentences.",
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
