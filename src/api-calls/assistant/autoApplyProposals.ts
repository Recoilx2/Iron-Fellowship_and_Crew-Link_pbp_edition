import {
  applyAssistantProposal,
  proposalAlreadyApplied,
  saveAssistantProposalState,
  type AssistantProposalDocument,
} from "api-calls/assistant/assistantProposals";
import { shownReference } from "functions/errorReference";
import { withReference } from "components/shared/Conversation/conversationFailure";
// The auto mark's field name is shared with the server function (#412),
// like the shape check: one source, so the two sides cannot drift.
import { ASSISTANT_PROPOSAL_AUTO_MARK } from "../../../supabase/functions/shared/assistantProposals";

/**
 * The GM assistant's auto-apply (#412, spec #251): with the GM's approval
 * mode on auto-apply, the server marks the world proposals it saves and
 * streams auto — a new NPC, location, lore entry or note, and any edit
 * (#422) — and this module applies those proposals without a click.
 *
 * It reuses Apply's own calls — `applyAssistantProposal`, the function the
 * Apply button runs — so an auto-applied item is written exactly as a
 * clicked one: through the GM's own session, under their own access rules.
 * The server writes no world content, and a world the GM may not write
 * refuses here as it would there. The module reads the mark on whatever
 * kind carries it, rather than naming kinds of its own, so each kind's
 * Apply call is the only place its writes are described.
 *
 * A draft is never auto: post drafts always reach a channel's composer
 * through the GM's own click, so the assistant never posts by itself. A
 * refused apply is saved failed with a generic message and a reference to
 * the log line, so the card says what happened without the refusal's own
 * wording (which can name rules, ids or rows).
 */

/**
 * What the GM reads when an auto apply is refused: generic, plus the reference.
 */
export const AUTO_APPLY_FAILED_MESSAGE = "The proposal could not be applied.";

/** The kinds auto-apply never applies by itself: a draft only ever reaches a composer. */
const NEVER_AUTO_KINDS: readonly string[] = ["post-draft"];

/**
 * True when the server marked this proposal auto: the GM's approval mode
 * was auto-apply when it was saved, and it is world content. A post draft
 * is never auto, whatever its payload says — the assistant never posts by
 * itself.
 */
export function isAutoProposal(proposal: AssistantProposalDocument): boolean {
  const payload = proposal.proposal;
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return false;
  }
  const marked = payload as Record<string, unknown>;
  const kind = typeof marked.kind === "string" ? marked.kind : proposal.kind;
  if (NEVER_AUTO_KINDS.includes(kind)) {
    return false;
  }
  return marked[ASSISTANT_PROPOSAL_AUTO_MARK] === true;
}

/**
 * The auto proposals among these still awaiting the GM, in the order given:
 * what the panel opens to and applies, whether they arrived on the stream
 * a moment ago or were saved while the panel was closed.
 */
export function pendingAutoProposals(
  proposals: readonly AssistantProposalDocument[]
): AssistantProposalDocument[] {
  return proposals.filter(
    (proposal) => proposal.state === "pending" && isAutoProposal(proposal)
  );
}

/**
 * Applies one auto proposal through Apply's own call and saves the outcome:
 * applied, with the applied-automatically flag the card reads as "Applied
 * automatically", or — when the GM's own call was refused — failed with a
 * generic message and the reference of the log line behind it. Never
 * throws: an auto apply runs unasked, so its failure is the card's news,
 * not an exception the thread would have to catch.
 */
export async function applyAutoProposal(params: {
  campaignId: string;
  proposal: AssistantProposalDocument;
}): Promise<AssistantProposalDocument> {
  const { campaignId, proposal } = params;
  try {
    await applyAssistantProposal({
      campaignId,
      proposal,
      appliedAutomatically: true,
    });
    return {
      ...proposal,
      state: "applied",
      problem: null,
      appliedAutomatically: true,
    };
  } catch (error) {
    // Another tab or a click already applied this proposal (#980): the
    // item exists and the row reads applied, so this tab reads it the
    // same way instead of saving a failure over the settled row.
    if (proposalAlreadyApplied(error)) {
      return { ...proposal, state: "applied", problem: null };
    }
    const problem = withReference(
      AUTO_APPLY_FAILED_MESSAGE,
      shownReference(error)
    );
    try {
      // The refused apply released its claim back to pending (#980), so
      // the failure lands only while the row is still pending — never
      // over a decision another tab has since saved.
      await saveAssistantProposalState({
        proposalId: proposal.id,
        state: "failed",
        problem,
        expectedState: "pending",
      });
    } catch {
      // The listener keeps the saved state; the card still shows this
      // failure, and the row is retried as auto only while it is pending.
    }
    return { ...proposal, state: "failed", problem };
  }
}

/**
 * Applies every pending auto proposal among these, one after another so
 * their cards fill in as each lands. `onResult` reports each outcome as it
 * happens (the thread updates that card and nothing else); the returned
 * list is the same outcomes in order.
 */
export async function applyAutoProposals(params: {
  campaignId: string;
  proposals: readonly AssistantProposalDocument[];
  onResult?: (applied: AssistantProposalDocument) => void;
}): Promise<AssistantProposalDocument[]> {
  const { campaignId, proposals, onResult } = params;
  const results: AssistantProposalDocument[] = [];
  for (const proposal of pendingAutoProposals(proposals)) {
    const result = await applyAutoProposal({ campaignId, proposal });
    results.push(result);
    onResult?.(result);
  }
  return results;
}
