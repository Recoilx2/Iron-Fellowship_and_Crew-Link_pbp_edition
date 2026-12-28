import { getSupabaseClient } from "config/supabase.config";
import { createApiFunction } from "api-calls/createApiFunction";
import type { Unsubscribe } from "api-calls/helpers.type";
import {
  broadcastRowsBinding,
  listenToRows,
} from "api-calls/realtime/listenToRows";
import { campaignGmTopic } from "api-calls/realtime/sharedTopics";
import { getCampaign } from "api-calls/campaign/getCampaign";
import { createNPC } from "api-calls/world/npcs/createNPC";
import { updateNPC } from "api-calls/world/npcs/updateNPC";
import { createLocation } from "api-calls/world/locations/createLocation";
import { updateLocation } from "api-calls/world/locations/updateLocation";
import { createLore } from "api-calls/world/lore/createLore";
import { updateLore } from "api-calls/world/lore/updateLore";
import { addNote } from "api-calls/notes/addNote";
import { updateNote } from "api-calls/notes/updateNote";
import { updateNoteShared } from "api-calls/notes/updateNoteShared";
import { CAMPAIGN_NOTES_TABLE } from "api-calls/notes/_getRef";
import { ensureWorldItemNotes } from "api-calls/world/worldNotes";
import {
  campaignNoteRef,
  noteDocumentStore,
  worldNoteRef,
} from "api-calls/notes/noteDocument";
import type { NPC } from "types/NPCs.type";
import {
  ASSISTANT_CONVERSATIONS_TABLE,
  ASSISTANT_MESSAGES_TABLE,
} from "./_getRef";
// The proposal shape check and the wire event are shared with the server
// function (ticket #407): one source, so the two sides of the wire cannot
// drift. The check is dependency-free on purpose.
import {
  checkAssistantProposal,
  type AssistantLocationEditProposal,
  type AssistantLocationProposal,
  type AssistantLoreEditProposal,
  type AssistantLoreProposal,
  type AssistantNoteEditProposal,
  type AssistantNoteProposal,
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
 * Follows every proposal in one campaign, across all of the GM's
 * conversations in it (#980): the access rules decide which rows
 * arrive — the owning GM sees their proposals, anyone else none.
 * Broadcasts on the campaign's GM assistant topic carry every assistant
 * table's rows, so the binding refreshes instead of applying row data
 * and the RLS-filtered fetch decides what this campaign may see.
 *
 * Campaign-wide (the trigger publishes a payload-free refresh on
 * that topic since #1233: proposals are private to their owning GM,
 * while every campaign GM may join the topic), not one
 * conversation's, so the thread's auto-apply
 * scan sees a marked proposal in a conversation the GM is not looking
 * at and applies it there too: by the time that conversation is opened
 * its card already reads applied, never a stale pending card for an
 * item that exists. Returns a plain unsubscribe function.
 */
export function listenToCampaignProposals(
  campaignId: string,
  dataHandler: {
    onProposals: (proposals: AssistantProposalDocument[]) => void;
    onLoaded: () => void;
  },
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  onError: (error: any) => void
): Unsubscribe {
  const { onProposals, onLoaded } = dataHandler;
  if (!campaignId) {
    onError(new Error("Must open a campaign to load its proposals."));
    return () => {};
  }
  const client = getSupabaseClient();
  let loaded = false;

  return listenToRows<AssistantProposalRow>({
    client,
    channelName: `assistant-proposals:campaign:${campaignId}`,
    bindings: [
      broadcastRowsBinding<AssistantProposalRow>({
        topic: campaignGmTopic(campaignId, "assistant"),
        optional: true,
        table: ASSISTANT_PROPOSALS_TABLE,
        getKey: (row) => row.id,
        refreshOnly: true,
      }),
    ],
    fetchRows: async () => {
      const { data: conversations, error: conversationsError } = await client
        .from(ASSISTANT_CONVERSATIONS_TABLE)
        .select("id")
        .eq("campaign_id", campaignId)
        .order("updated_at", { ascending: false });
      if (conversationsError) {
        throw conversationsError;
      }
      const conversationIds = (
        (conversations ?? []) as Array<{ id: string }>
      ).map((row) => row.id);
      if (conversationIds.length === 0) {
        return [];
      }
      // Proposals ride embedded on their replies, so the only id list
      // in a query is the campaign's conversations — a campaign's
      // messages would outgrow a message-id list in the URL (#980).
      const { data: messages, error: messagesError } = await client
        .from(ASSISTANT_MESSAGES_TABLE)
        .select("id, assistant_proposals(*)")
        .in("conversation_id", conversationIds)
        .order("created_at", { ascending: true });
      if (messagesError) {
        throw messagesError;
      }
      const withProposals = (messages ?? []) as unknown as Array<{
        assistant_proposals?: AssistantProposalRow[] | null;
      }>;
      return withProposals.flatMap((row) => row.assistant_proposals ?? []);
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
  });
}

/**
 * What applying a proposal says when it was already applied — by
 * another tab, a click during an auto-apply, or this same tab holding
 * the settled document (#980). The apply refuses without writing the
 * item again, and callers that must not overwrite the settled row
 * (auto-apply's failed save) read the refusal through
 * `proposalAlreadyApplied`.
 */
export const PROPOSAL_ALREADY_APPLIED_MESSAGE =
  "This proposal has already been applied.";

/** True when an apply was refused as already applied (#980). */
export function proposalAlreadyApplied(error: unknown): boolean {
  return (
    error instanceof Error &&
    error.message === PROPOSAL_ALREADY_APPLIED_MESSAGE
  );
}

/**
 * Remembers what the GM did with a proposal, on the proposal row
 * itself: applied or dismissed from its card (a later ticket's
 * auto-apply also marks failed here). Only the owning GM may write;
 * anyone else's update matches no row, which reads as "proposal not
 * found".
 *
 * `expectedState` (#980) makes the write conditional on the row still
 * being in that state: a row another tab has since decided matches no
 * row and reads as not found, so a claim on a pending proposal — or a
 * failed save over a just-released claim — can never overwrite a
 * decision that has already landed.
 */
export const saveAssistantProposalState = createApiFunction<
  {
    proposalId: string;
    state: AssistantProposalState;
    problem?: string | null;
    /**
     * Set when the GM's browser applied it without a click (#412's
     * auto-apply); absent leaves the row's own flag alone, which reads as
     * applied from the card.
     */
    appliedAutomatically?: boolean;
    /** Only write while the row is still in this state (#980). */
    expectedState?: AssistantProposalState;
  },
  void
>(async (params) => {
  await updateProposalStateRow(params);
}, "Failed to save the proposal state.");

/**
 * The proposal state update itself, without the toast every other
 * save carries: the apply's claim and release (#980) call it directly,
 * because a claim another tab won is the expected race outcome, not a
 * failure to announce — the card settles on the applied state itself.
 * Throws "Proposal not found." when no row matched (another GM's
 * proposal, or a state condition another decision beat).
 */
async function updateProposalStateRow(params: {
  proposalId: string;
  state: AssistantProposalState;
  problem?: string | null;
  appliedAutomatically?: boolean;
  expectedState?: AssistantProposalState;
}): Promise<void> {
  const {
    proposalId,
    state,
    problem = null,
    appliedAutomatically,
    expectedState,
  } = params;
  if (!proposalId || proposalId.trim().length === 0) {
    throw new Error("A proposal is required to save its state.");
  }
  let update = getSupabaseClient()
    .from(ASSISTANT_PROPOSALS_TABLE)
    .update({
      state,
      problem,
      ...(appliedAutomatically === undefined
        ? {}
        : { applied_automatically: appliedAutomatically }),
    })
    .eq("id", proposalId);
  if (expectedState !== undefined) {
    update = update.eq("state", expectedState);
  }
  const { data, error } = await update.select("id");
  if (error || !data || data.length === 0) {
    throw error ?? new Error("Proposal not found.");
  }
}

/**
 * Applies one pending proposal through the GM's own calls and marks it
 * applied: an NPC proposal creates the NPC in the campaign's linked
 * world with createNPC (the same call the world page uses); an NPC edit
 * (#418) updates only the changed fields with updateNPC and writes the
 * changed notes through the Note document module's session; a location
 * or lore proposal (#408) creates the item with createLocation or
 * createLore, names it with updateLocation or updateLore, and writes its
 * proposed text into the new item's note documents; a note proposal
 * (#408) adds a campaign note with addNote (GM-only unless the proposal
 * shares it), titles it with updateNote and writes its body through the
 * Note document module; a location, lore or note edit (#419) updates
 * only the changed fields — the row fields through updateLocation,
 * updateLore, updateNote and updateNoteShared, the long text through the
 * Note document module's session, never a direct write to the note
 * bytes, so a GM with the item open keeps the edit. The campaign read
 * and the writes both carry the GM's own session, so a world the GM may
 * not write refuses here, exactly as it would from the world page.
 * Throws when the proposal cannot be read or applied; the card shows
 * the problem and the proposal stays pending.
 *
 * `appliedAutomatically` (#412) is the one difference an auto apply makes:
 * the same writes, the same access rules, and the row marked applied with
 * the flag the card reads as "Applied automatically".
 *
 * One proposal is applied once, whoever applies it first (#980): the
 * apply claims the row first — a conditional update to applied that
 * matches only a still-pending row — and only then writes the item, so
 * a second tab or a click during an auto-apply finds no pending row to
 * claim, refuses with `PROPOSAL_ALREADY_APPLIED_MESSAGE`, and writes
 * nothing. A refused write releases the claim back to pending, so the
 * card keeps its retry exactly as before; a document whose state is
 * not pending refuses the same way without asking the database.
 */
export async function applyAssistantProposal(params: {
  campaignId: string;
  proposal: AssistantProposalDocument;
  /** True when the browser applied it without a click (auto-apply, #412). */
  appliedAutomatically?: boolean;
}): Promise<void> {
  const { campaignId, proposal, appliedAutomatically = false } = params;
  if (proposal.state !== "pending") {
    throw new Error(
      proposal.state === "applied"
        ? PROPOSAL_ALREADY_APPLIED_MESSAGE
        : "This proposal is no longer pending."
    );
  }
  const checked = checkAssistantProposal(proposal.proposal);
  if ("problem" in checked) {
    throw new Error(checked.problem);
  }
  const item: AssistantProposal = checked.proposal;
  // Widened to string so a future kind the apply does not know still
  // refuses here instead of narrowing to never.
  const kind: string = item.kind;
  await claimProposalForApply(proposal, appliedAutomatically);
  try {
    await writeProposalItem(campaignId, item, kind);
  } catch (error) {
    await releaseProposalClaim(proposal.id);
    throw error;
  }
}

/**
 * Claims one pending proposal for applying (#980): the conditional
 * update to applied (with the auto-apply flag when this apply is one)
 * that only a still-pending row matches. No row matched — another tab
 * or a click already claimed it, or the row is not this GM's to write —
 * refuses as already applied, saying so.
 */
async function claimProposalForApply(
  proposal: AssistantProposalDocument,
  appliedAutomatically: boolean
): Promise<void> {
  try {
    await updateProposalStateRow({
      proposalId: proposal.id,
      state: "applied",
      ...(appliedAutomatically ? { appliedAutomatically: true } : {}),
      expectedState: "pending",
    });
  } catch (error) {
    if (error instanceof Error && /not found/i.test(error.message)) {
      throw new Error(PROPOSAL_ALREADY_APPLIED_MESSAGE);
    }
    throw error;
  }
}

/**
 * Releases an apply's claim back to pending when writing the item was
 * refused (#980), so the card stays pending with its retry. Retried,
 * because a claim left applied with no item behind it would read as
 * applied and lose that retry; the claim the release matches is this
 * apply's own, and a release that still cannot land leaves the
 * original refusal to report rather than masking it.
 */
async function releaseProposalClaim(proposalId: string): Promise<void> {
  // A claim left applied with no item behind it would read as applied
  // and lose its retry, so a transient failure gets further attempts
  // before giving up — the original refusal still reports either way.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await updateProposalStateRow({
        proposalId,
        state: "pending",
        problem: null,
        appliedAutomatically: false,
        expectedState: "applied",
      });
      return;
    } catch {
      // Fall through to the next attempt; the listener keeps the
      // saved state beside the original refusal.
    }
  }
}

/** Writes one claimed proposal's item through the GM's own calls (#980). */
async function writeProposalItem(
  campaignId: string,
  item: AssistantProposal,
  kind: string
): Promise<void> {
  if (kind === "note") {
    // A campaign note belongs to the campaign, not its world (#408).
    await applyCampaignNote(campaignId, item as AssistantNoteProposal);
  } else if (kind === "note-edit") {
    // A note edit reads and writes the campaign's own notes (#419).
    await applyNoteEdit(campaignId, item as AssistantNoteEditProposal);
  } else {
    const campaign = await getCampaign(campaignId);
    if (!campaign.worldId) {
      throw new Error("This campaign has no linked world.");
    }
    if (item.kind === "npc") {
      await createNPC({
        worldId: campaign.worldId,
        npc: { name: item.name, voice: item.voice },
      });
    } else if (item.kind === "npc-edit") {
      await applyNPCEdit(campaign.worldId, item);
    } else if (item.kind === "location") {
      await applyLocation(campaign.worldId, item);
    } else if (item.kind === "lore") {
      await applyLore(campaign.worldId, item);
    } else if (item.kind === "location-edit") {
      await applyLocationEdit(campaign.worldId, item);
    } else if (item.kind === "lore-edit") {
      await applyLoreEdit(campaign.worldId, item);
    } else {
      throw new Error(`A ${kind} proposal cannot be applied here.`);
    }
  }
}

/**
 * Applies one location proposal (#408): the location is created blank
 * with createLocation (the same call the world page uses), named with
 * updateLocation, and its proposed text is written into the new
 * location's own note documents — the description into the note shared
 * with players, the GM details into the GM-only note — through the Note
 * document module's session, never a direct write to the note bytes.
 */
async function applyLocation(
  worldId: string,
  item: AssistantLocationProposal
): Promise<void> {
  const locationId = await createLocation({ worldId });
  await updateLocation({
    worldId,
    locationId,
    location: { name: item.name },
  });
  const ids = await ensureWorldItemNotes(worldId, "location", locationId);
  if (item.description !== undefined) {
    await noteDocumentStore.replaceText(
      worldNoteRef(ids.publicNoteId),
      item.description
    );
  }
  if (item.gmDetails !== undefined) {
    await noteDocumentStore.replaceText(
      worldNoteRef(ids.gmNoteId),
      item.gmDetails
    );
  }
}

/**
 * Applies one lore proposal (#408): the lore entry is created blank
 * with createLore, named with updateLore, and its proposed text is
 * written into the new entry's public note document through the Note
 * document module's session.
 */
async function applyLore(
  worldId: string,
  item: AssistantLoreProposal
): Promise<void> {
  const loreId = await createLore({ worldId });
  await updateLore({ worldId, loreId, lore: { name: item.name } });
  const ids = await ensureWorldItemNotes(worldId, "lore", loreId);
  if (item.text !== undefined) {
    await noteDocumentStore.replaceText(
      worldNoteRef(ids.publicNoteId),
      item.text
    );
  }
}

/**
 * The sort order a new campaign note appends at: one past the highest
 * existing order, read with the GM's own session (row-level security
 * stays the gate), or 1 when the campaign has no notes yet.
 */
async function nextCampaignNoteOrder(campaignId: string): Promise<number> {
  const { data, error } = await getSupabaseClient()
    .from(CAMPAIGN_NOTES_TABLE)
    .select("sort_order")
    .eq("campaign_id", campaignId);
  if (error) {
    throw error;
  }
  const orders = ((data ?? []) as Array<{ sort_order: unknown }>)
    .map((row) => row.sort_order)
    .filter((order): order is number => typeof order === "number");
  return orders.length > 0 ? Math.max(...orders) + 1 : 1;
}

/**
 * Applies one note proposal (#408): a campaign note added with addNote
 * — GM-only unless the proposal shares it — titled with updateNote, its
 * body written into the note's document through the Note document
 * module's session. A campaign note needs no linked world.
 */
async function applyCampaignNote(
  campaignId: string,
  item: AssistantNoteProposal
): Promise<void> {
  const order = await nextCampaignNoteOrder(campaignId);
  const noteId = await addNote({
    campaignId,
    order,
    shared: item.shared ?? false,
  });
  await updateNote({
    campaignId,
    characterId: undefined,
    noteId,
    title: item.name,
  });
  if (item.body !== undefined) {
    await noteDocumentStore.replaceText(campaignNoteRef(noteId), item.body);
  }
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

/**
 * Applies one location edit (#419): only the changed fields — a changed
 * name through updateLocation (the same call the world page uses), the
 * changed long texts through the Note document module's session (the
 * description into the note shared with players, the GM details into
 * the GM-only note), never a direct write to the note bytes, so a GM
 * with the location open keeps the edit live.
 */
async function applyLocationEdit(
  worldId: string,
  edit: AssistantLocationEditProposal
): Promise<void> {
  const locationId = edit.locationId;
  if (!locationId) {
    throw new Error("This edit proposal names no location to update.");
  }
  if (edit.changes.name !== undefined) {
    await updateLocation({
      worldId,
      locationId,
      location: { name: edit.changes.name },
    });
  }
  if (
    edit.changes.description !== undefined ||
    edit.changes.gmDetails !== undefined
  ) {
    const ids = await ensureWorldItemNotes(worldId, "location", locationId);
    if (edit.changes.description !== undefined) {
      await noteDocumentStore.replaceText(
        worldNoteRef(ids.publicNoteId),
        edit.changes.description
      );
    }
    if (edit.changes.gmDetails !== undefined) {
      await noteDocumentStore.replaceText(
        worldNoteRef(ids.gmNoteId),
        edit.changes.gmDetails
      );
    }
  }
}

/**
 * Applies one lore edit (#419): only the changed fields — a changed
 * name through updateLore, a changed text through the Note document
 * module's session into the entry's public note.
 */
async function applyLoreEdit(
  worldId: string,
  edit: AssistantLoreEditProposal
): Promise<void> {
  const loreId = edit.loreId;
  if (!loreId) {
    throw new Error("This edit proposal names no lore entry to update.");
  }
  if (edit.changes.name !== undefined) {
    await updateLore({
      worldId,
      loreId,
      lore: { name: edit.changes.name },
    });
  }
  if (edit.changes.text !== undefined) {
    const ids = await ensureWorldItemNotes(worldId, "lore", loreId);
    await noteDocumentStore.replaceText(
      worldNoteRef(ids.publicNoteId),
      edit.changes.text
    );
  }
}

/**
 * Applies one campaign note edit (#419): only the changed fields — a
 * changed title through updateNote, a changed shared flag through
 * updateNoteShared (the same calls the notes screen uses), a changed
 * body through the Note document module's session, never a direct
 * write to the note bytes, so a GM with the note open keeps the edit
 * live. A campaign note needs no linked world.
 */
async function applyNoteEdit(
  campaignId: string,
  edit: AssistantNoteEditProposal
): Promise<void> {
  const noteId = edit.noteId;
  if (!noteId) {
    throw new Error("This edit proposal names no note to update.");
  }
  if (edit.changes.name !== undefined) {
    await updateNote({
      campaignId,
      characterId: undefined,
      noteId,
      title: edit.changes.name,
    });
  }
  if (edit.changes.shared !== undefined) {
    await updateNoteShared({
      campaignId,
      characterId: undefined,
      noteId,
      shared: edit.changes.shared,
    });
  }
  if (edit.changes.body !== undefined) {
    await noteDocumentStore.replaceText(
      campaignNoteRef(noteId),
      edit.changes.body
    );
  }
}
