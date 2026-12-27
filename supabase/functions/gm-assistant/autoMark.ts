/**
 * The auto mark (ticket #412, spec #251): with the GM's approval mode on
 * auto-apply, the world proposal the server saves and streams — a new NPC
 * here, and the other world kinds once #422 extends it — is marked auto,
 * so the GM's browser applies it straight away through the same calls the
 * Apply button uses: the GM's own session stays the gate, and the server
 * writes no world content itself.
 *
 * The mark lives in the proposal's own payload (the field the shared
 * shape check ignores and keeps), so the saved row carries it too and a
 * reload still reads the proposal as one to apply without a click. That
 * is why no migration is needed: the row's columns are unchanged.
 *
 * A post draft is never marked, whatever the mode: a draft reaches a
 * channel's composer through the GM's own click, and the assistant never
 * posts by itself. A refused proposal is never marked either: there is
 * nothing for the browser to apply.
 */
import type { GmAssistantEnv, UpstreamFetch } from "./env.ts";
import { postgrest } from "../_shared/ai/postgrest.ts";
import {
  ASSISTANT_PROPOSAL_AUTO_MARK,
  type AssistantPostDraftProposal,
  type AssistantProposal,
} from "../shared/assistantProposals.ts";
import type { CheckedProposal } from "./proposalTools.ts";

/**
 * The payload field the auto mark sets. The shared shape check ignores
 * fields a kind does not name, so a marked proposal still reads and still
 * applies; the browser's auto-apply module reads this one field.
 */
export const AUTO_MARK_FIELD = ASSISTANT_PROPOSAL_AUTO_MARK;

/** A payload as the auto mark leaves it: the proposal, plus the mark. */
type AutoMarkedProposal = (
  | AssistantProposal
  | AssistantPostDraftProposal
) & { auto?: boolean };

/**
 * The kinds auto-apply saves straight away in this ticket: a new NPC.
 * The next auto-apply ticket (#422) extends this list to locations, lore,
 * notes and their edits — which is why the browser's auto-apply module
 * reads the mark on whatever kind carries it, rather than naming kinds of
 * its own.
 */
const AUTO_KINDS: readonly string[] = ["npc"];

/**
 * True when this checked proposal is one auto-apply saves straight away:
 * a world kind, awaiting the GM (pending), with the GM's approval mode on
 * auto-apply.
 */
export function savesAutomatically(
  approvalMode: string | null,
  kind: string,
  state: string,
): boolean {
  return (
    approvalMode === "auto-apply" &&
    state === "pending" &&
    AUTO_KINDS.includes(kind)
  );
}

/**
 * The GM's approval mode for a campaign, read with the caller's JWT from
 * their own settings row: "auto-apply" only when that row says so, else
 * explicit — the default, which is also what no row at all and a failed
 * read give, so a mode the server could not read never applies anything
 * without a click.
 */
export async function readApprovalMode(
  env: GmAssistantEnv,
  callerToken: string,
  userId: string,
  campaignId: string,
  fetchImpl: UpstreamFetch,
): Promise<string> {
  const { status, rows } = await postgrest(
    env,
    callerToken,
    `assistant_settings?campaign_id=eq.${encodeURIComponent(campaignId)}&gm_id=eq.${encodeURIComponent(userId)}&select=approval_mode`,
    fetchImpl,
  );
  if (status !== 200 || rows.length === 0) return "explicit";
  const mode = (rows[0] as { approval_mode?: unknown }).approval_mode;
  return mode === "auto-apply" ? "auto-apply" : "explicit";
}

/**
 * The checked proposal as it is saved and streamed: its payload marked
 * auto when auto-apply applies to it, else the proposal unchanged. An
 * invalid proposal keeps whatever the refused call carried, unmarked.
 */
export function markAutoProposal(
  checked: CheckedProposal,
  approvalMode: string | null,
): CheckedProposal {
  if (!savesAutomatically(approvalMode, checked.kind, checked.state)) {
    return checked;
  }
  const payload = checked.proposal;
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return checked;
  }
  const marked = payload as AssistantProposal | AssistantPostDraftProposal;
  const proposal: AutoMarkedProposal = { ...marked, [AUTO_MARK_FIELD]: true };
  return { ...checked, proposal };
}
