import { Typography } from "@mui/material";
import type { AssistantProposalDocument } from "api-calls/assistant/assistantProposals";
import {
  checkAssistantProposal,
  type AssistantNoteProposal,
} from "../../../../supabase/functions/shared/assistantProposals";
import {
  ProposalCardShell,
  ProposalTextField,
} from "./ProposalCardShell";
import { refusedProposalName } from "./proposalRefusedName";

/**
 * The preview card for one proposed new campaign note (ticket #408,
 * spec #251): its title, its body (living in the note's document when
 * applied) and whether it is GM-only — the default — or shared with
 * players. Apply and Dismiss while pending, and its saved state once
 * the GM has acted, so a reload shows the same card. A proposal the
 * server marked invalid, or one whose apply was refused, shows the
 * problem and no Apply.
 */
export function NoteProposalCard(props: {
  proposal: AssistantProposalDocument;
  onApply?: () => void;
  onDismiss?: () => void;
  applying?: boolean;
  /** The refusal from the latest Apply attempt, shown while pending. */
  applyProblem?: string | null;
}) {
  const { proposal, onApply, onDismiss, applying, applyProblem } = props;
  const checked = checkAssistantProposal(proposal.proposal);
  const item: AssistantNoteProposal | null =
    "ok" in checked && checked.proposal.kind === "note"
      ? checked.proposal
      : null;
  return (
    <ProposalCardShell
      label={"New note"}
      proposal={proposal}
      readable={item !== null}
      refusedName={refusedProposalName(proposal.proposal)}
      onApply={onApply}
      onDismiss={onDismiss}
      applying={applying}
      applyProblem={applyProblem}
    >
      {item && (
        <>
          <Typography variant={"subtitle2"}>{item.name}</Typography>
          <Typography variant={"caption"} color={"text.secondary"}>
            {item.shared === true ? "Shared with players" : "GM-only"}
          </Typography>
          <ProposalTextField label={"Body"} text={item.body} />
        </>
      )}
    </ProposalCardShell>
  );
}
