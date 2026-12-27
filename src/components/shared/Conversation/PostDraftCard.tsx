import { Typography } from "@mui/material";
import type { AssistantProposalDocument } from "api-calls/assistant/assistantProposals";
import {
  checkAssistantPostDraft,
  type AssistantPostDraftProposal,
} from "../../../../supabase/functions/shared/assistantProposals";
import {
  ProposalCardShell,
  ProposalTextField,
} from "./ProposalCardShell";

/**
 * A lenient read of a draft payload's channel, for the states whose
 * payload did not pass the check (invalid, failed): the GM still sees
 * which channel the refused draft named, beside the problem.
 */
function refusedDraftChannel(payload: unknown): string | null {
  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    return null;
  }
  const channel = (payload as Record<string, unknown>).channel;
  return typeof channel === "string" && channel.trim() ? channel : null;
}

/**
 * The card for one drafted post (ticket #409, spec #251): it names the
 * channel the draft targets and shows the drafted text, with Send to
 * composer and Dismiss while pending, and its saved state — Sent or
 * Dismissed — once the GM has acted, so a reload shows the same card.
 * The assistant never posts: Send to composer only fills that
 * channel's composer, unsent, through the host's callback, and the
 * card itself writes nothing. A draft the server marked invalid shows
 * the problem and no Send to composer.
 */
export function PostDraftCard(props: {
  proposal: AssistantProposalDocument;
  onApply?: () => void;
  onDismiss?: () => void;
  applying?: boolean;
  /** The refusal from the latest Send-to-composer attempt, shown while pending. */
  applyProblem?: string | null;
}) {
  const { proposal, onApply, onDismiss, applying, applyProblem } = props;
  const checked = checkAssistantPostDraft(proposal.proposal);
  const draft: AssistantPostDraftProposal | null =
    "ok" in checked ? checked.proposal : null;
  return (
    <ProposalCardShell
      label={"Post draft"}
      proposal={proposal}
      readable={draft !== null}
      refusedName={refusedDraftChannel(proposal.proposal)}
      onApply={onApply}
      onDismiss={onDismiss}
      applying={applying}
      applyProblem={applyProblem}
      applyLabel={"Send to composer"}
      applyAriaLabel={"Send draft to composer"}
    >
      {draft && (
        <>
          <Typography variant={"subtitle2"}># {draft.channel}</Typography>
          <ProposalTextField label={"Drafted post"} text={draft.text} />
        </>
      )}
    </ProposalCardShell>
  );
}
