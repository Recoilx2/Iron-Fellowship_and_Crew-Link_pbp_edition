/**
 * The auto mark (ticket #412, spec #251): with the GM's approval mode on
 * auto-apply, the world proposal the server saves and streams — a new
 * NPC, location, lore entry or note, or an edit to any of them (#422) —
 * is marked auto, so the GM's browser applies it straight away through
 * the same calls the Apply button uses: the GM's own session stays the
 * gate, and the server writes no world content itself.
 *
 * The mark lives in the proposal's own payload (the field the shared
 * shape check ignores and keeps), so the saved row carries it too and a
 * reload still reads the proposal as one to apply without a click. That
 * is why no migration is needed: the row's columns are unchanged. The
 * check drops a mark the model wrote in its own arguments (#422), so a
 * reply cannot talk its proposal past the GM's explicit approval: only
 * this module ever sets one.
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
  type AssistantProposalKind,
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
 * The kinds auto-apply saves straight away: every kind of world content
 * the assistant proposes — a new NPC, location, lore entry or note, and
 * an edit to any of them (#422). A post draft is never among them, in any
 * mode: it only ever reaches a channel's composer through the GM's own
 * click, so nothing here writes a chat post. Typed by the shared kind
 * union, so a kind that union gains has to be named here (or deliberately
 * left card-only).
 *
 * This is not the same list as `WORLD_KINDS` in proposalTools: that names
 * the kinds that need the campaign's linked world, while a campaign note
 * lives beside it — and auto-apply covers it too.
 */
const AUTO_KINDS: readonly AssistantProposalKind[] = [
  "npc",
  "location",
  "lore",
  "note",
  "npc-edit",
  "location-edit",
  "lore-edit",
  "note-edit",
];

/** True when this kind is a world kind auto-apply covers. */
function isAutoKind(kind: string): boolean {
  return (AUTO_KINDS as readonly string[]).includes(kind);
}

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
    isAutoKind(kind)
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
