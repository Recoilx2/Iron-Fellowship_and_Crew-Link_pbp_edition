import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import type { Unsubscribe } from "api-calls/helpers.type";
import {
  broadcastRowsBinding,
  listenToRowsDeferred,
} from "api-calls/realtime/listenToRows";
import {
  campaignGmTopic,
  campaignIdsForConversation,
} from "api-calls/realtime/sharedTopics";
import { getCampaign } from "api-calls/campaign/getCampaign";
import { createNPC } from "api-calls/world/npcs/createNPC";
import { updateNPC } from "api-calls/world/npcs/updateNPC";
import { ensureWorldItemNotes } from "api-calls/world/worldNotes";
import {
  noteDocumentStore,
  worldNoteRef,
} from "api-calls/notes/noteDocument";
import type { NPC } from "types/NPCs.type";
import {
  ASSISTANT_MESSAGES_TABLE,
} from "./_getRef";
// The proposal shape check and the wire event are shared with the server
// function (ticket #407): one source, so the two sides of the wire cannot
// drift. The check is dependency-free on purpose.
import {
  checkAssistantProposal,
  type AssistantNPCEditProposal,
  type AssistantProposal,
} from "../../../supabase/functions/shared/assistantProposals";
import type { GmAssistantProposalEvent } from "../../../supabase/functions/gm-assistant/protocol";

/**
 * Browser client for the GM assistant's proposals (ticket #407, spec
 * #251): the items the assistant proposes with its propose_campaign_item
 * tool, kept on the reply that carried them. This module owns its own
 * types (the shared assistant types file stays the conversation,
 * message and settings shapes); the proposal card switch and the GM
 * assistant thread read them from here.
 *
 * The access rules decide what arrives: proposals read and write only
 * through the conversation-owner check, so the owning GM sees their
 * proposals while a co-GM, a player and an outsider see none. Apply
 * creates the item through the GM's own world calls (createNPC), never
 * through a server-side write, so the GM's own access rules stay the
 * gate.
 */

export const ASSISTANT_PROPOSALS_TABLE = "assistant_proposals";

/**
 * The full state set (ticket #407): pending (awaiting the GM), invalid
 * (the server's check refused it, with the problem), applied and
 * dismissed (the GM's outcome from the card), sent and failed (the
 * auto-apply pipeline a later ticket drives).
 */
export type AssistantProposalState =
  | "pending"
  | "invalid"
  | "applied"
  | "dismissed"
  | "sent"
  | "failed";

/** One assistant_proposals row, as PostgREST returns it. */
export interface AssistantProposalRow {
  id: string;
  message_id: string;
  kind: string;
  proposal: unknown;
  state: string;
  problem: string | null;
  applied_automatically: boolean;
  created_at: string;
  updated_at: string;
}

/** One proposal as the thread and its cards read it. */
export interface AssistantProposalDocument {
  id: string;
  /** The reply this proposal belongs to. */
  messageId: string;
  kind: string;
  /** The checked payload (for an invalid proposal, what was refused). */
  proposal: unknown;
  state: AssistantProposalState;
  /** The problem an invalid or failed proposal names. */
  problem: string | null;
  /** True when the browser applied it without a click (a later ticket's auto-apply). */
  appliedAutomatically: boolean;
  createdAt: string;
}

const STATES: readonly AssistantProposalState[] = [
  "pending",
  "invalid",
  "applied",
  "dismissed",
  "sent",
  "failed",
];

export function proposalRowToDocument(
  row: AssistantProposalRow
): AssistantProposalDocument {
  return {
    id: row.id,
    messageId: row.message_id,
    kind: row.kind,
    proposal: row.proposal,
    state: STATES.includes(row.state as AssistantProposalState)
      ? (row.state as AssistantProposalState)
      : "pending",
    problem: typeof row.problem === "string" ? row.problem : null,
    appliedAutomatically: row.applied_automatically === true,
    createdAt: row.created_at,
  };
}

/**
 * The document a streamed proposal event carries, or null when the
 * event names no saved proposal (the save failed; there is nothing to
 * attach to a reply, and a reload would lose it anyway).
 */
export function proposalEventToDocument(
  event: GmAssistantProposalEvent
): AssistantProposalDocument | null {
  if (event.type !== "proposal" || !event.proposalId || !event.messageId) {
    return null;
  }
  return {
    id: event.proposalId,
    messageId: event.messageId,
    kind: event.kind,
    proposal: event.proposal,
    state: event.state,
    problem: typeof event.problem === "string" ? event.problem : null,
    appliedAutomatically: false,
    createdAt: "",
  };
}

/**
 * Follows one conversation's proposals. The access rules decide which
 * rows arrive: the owning GM sees their proposals, anyone else none.
 * Broadcasts on the campaign's GM assistant topic carry every assistant
 * table's rows, so the binding refreshes instead of applying row data
 * and the RLS-filtered fetch decides what this conversation may see.
 * Returns a plain unsubscribe function.
 */
export function listenToProposals(
  conversationId: string,
  dataHandler: {
    onProposals: (proposals: AssistantProposalDocument[]) => void;
    onLoaded: () => void;
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onError: (error: any) => void
): Unsubscribe {
  const { onProposals, onLoaded } = dataHandler;
  if (!conversationId) {
    onError(new Error("Must open a conversation to load its proposals."));
    return () => {};
  }
  const client = getSupabaseClient();
  let loaded = false;

  return listenToRowsDeferred<AssistantProposalRow>(
    async () => ({
      client,
      channelName: `assistant-proposals:${conversationId}`,
      bindings: [
        ...(await campaignIdsForConversation(client, conversationId)).map(
          (campaignId) =>
            broadcastRowsBinding<AssistantProposalRow>({
              topic: campaignGmTopic(campaignId, "assistant"),
              optional: true,
              table: ASSISTANT_PROPOSALS_TABLE,
              getKey: (row) => row.id,
              refreshOnly: true,
            })
        ),
      ],
      fetchRows: async () => {
        const { data: messages, error: messagesError } = await client
          .from(ASSISTANT_MESSAGES_TABLE)
          .select("id")
          .eq("conversation_id", conversationId);
        if (messagesError) {
          throw messagesError;
        }
        const ids = ((messages ?? []) as Array<{ id: string }>).map(
          (row) => row.id
        );
        if (ids.length === 0) {
          return [];
        }
        const { data, error } = await client
          .from(ASSISTANT_PROPOSALS_TABLE)
          .select("*")
          .in("message_id", ids);
        if (error) {
          throw error;
        }
        return (data ?? []) as unknown as AssistantProposalRow[];
      },
      getKey: (row: AssistantProposalRow) => row.id,
      getUpdatedAt: (row: AssistantProposalRow) => row.updated_at,
      onRows: (rows: AssistantProposalRow[]) => {
        onProposals(rows.map((row) => proposalRowToDocument(row)));
        if (!loaded) {
          loaded = true;
          onLoaded();
        }
      },
      onError,
    }),
    onError
  );
}

/**
 * Remembers what the GM did with a proposal, on the proposal row
 * itself: applied or dismissed from its card (a later ticket's
 * auto-apply also marks failed here). Only the owning GM may write;
 * anyone else's update matches no row, which reads as "proposal not
 * found".
 */
export const saveAssistantProposalState = createApiFunction<
  {
    proposalId: string;
    state: AssistantProposalState;
    problem?: string | null;
  },
  void
>(async (params) => {
  const { proposalId, state, problem = null } = params;
  if (!proposalId || proposalId.trim().length === 0) {
    throw new Error("A proposal is required to save its state.");
  }
  const { data, error } = await getSupabaseClient()
    .from(ASSISTANT_PROPOSALS_TABLE)
    .update({ state, problem })
    .eq("id", proposalId)
    .select("id");
  if (error || !data || data.length === 0) {
    throw error ?? new Error("Proposal not found.");
  }
}, "Failed to save the proposal state.");

/**
 * Applies one pending proposal through the GM's own calls and marks it
 * applied: an NPC proposal creates the NPC in the campaign's linked
 * world with createNPC (the same call the world page uses); an NPC edit
 * (#418) updates only the changed fields with updateNPC and writes the
 * changed notes through the Note document module's session. The campaign
 * read and the writes both carry the GM's own session, so a world the GM
 * may not write refuses here, exactly as it would from the world page.
 * Throws when the proposal cannot be read or applied; the card shows the
 * problem and the proposal stays pending.
 */
export async function applyAssistantProposal(params: {
  campaignId: string;
  proposal: AssistantProposalDocument;
}): Promise<void> {
  const { campaignId, proposal } = params;
  const checked = checkAssistantProposal(proposal.proposal);
  if ("problem" in checked) {
    throw new Error(checked.problem);
  }
  const item: AssistantProposal = checked.proposal;
  // Widened to string so a future kind the apply does not know still
  // refuses here instead of narrowing to never.
  const kind: string = item.kind;
  if (kind !== "npc" && kind !== "npc-edit") {
    throw new Error(`A ${kind} proposal cannot be applied here.`);
  }
  const campaign = await getCampaign(campaignId);
  if (!campaign.worldId) {
    throw new Error("This campaign has no linked world.");
  }
  if (item.kind === "npc") {
    await createNPC({
      worldId: campaign.worldId,
      npc: { name: item.name, voice: item.voice },
    });
  } else {
    await applyNPCEdit(campaign.worldId, item);
  }
  await saveAssistantProposalState({
    proposalId: proposal.id,
    state: "applied",
  });
}

/**
 * Applies one NPC edit (#418): only the changed row fields go through
 * updateNPC (the same call the NPC page uses), and the changed notes go
 * through the Note document module — a short note-server session as one
 * more collaborator, never a direct write to the note bytes, so a GM
 * with the NPC open keeps the edit live.
 */
async function applyNPCEdit(
  worldId: string,
  edit: AssistantNPCEditProposal
): Promise<void> {
  const npcId = edit.npcId;
  if (!npcId) {
    throw new Error("This edit proposal names no NPC to update.");
  }
  const rowUpdate: Partial<NPC> = {};
  if (edit.changes.name !== undefined) rowUpdate.name = edit.changes.name;
  if (edit.changes.pronouns !== undefined) {
    rowUpdate.pronouns = edit.changes.pronouns;
  }
  if (edit.changes.species !== undefined) {
    rowUpdate.species = edit.changes.species;
  }
  if (edit.changes.voice !== undefined) rowUpdate.voice = edit.changes.voice;
  if (edit.changes.rank !== undefined) {
    rowUpdate.rank = edit.changes.rank as NPC["rank"];
  }
  if (edit.changes.callsign !== undefined) {
    rowUpdate.callsign = edit.changes.callsign;
  }
  if (Object.keys(rowUpdate).length > 0) {
    await updateNPC({ worldId, npcId, npc: rowUpdate });
  }
  if (edit.changes.notes !== undefined || edit.changes.gmNotes !== undefined) {
    const ids = await ensureWorldItemNotes(worldId, "npc", npcId);
    if (edit.changes.notes !== undefined) {
      await noteDocumentStore.replaceText(
        worldNoteRef(ids.publicNoteId),
        edit.changes.notes
      );
    }
    if (edit.changes.gmNotes !== undefined) {
      await noteDocumentStore.replaceText(
        worldNoteRef(ids.gmNoteId),
        edit.changes.gmNotes
      );
    }
  }
}
