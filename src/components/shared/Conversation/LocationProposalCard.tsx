import { Typography } from "@mui/material";
import type { AssistantProposalDocument } from "api-calls/assistant/assistantProposals";
// The proposal shape check is shared with the server function (ticket
// #407): the card reads a saved proposal field for field through the
// same check the server saved it with, so a proposal saved pending is a
// proposal the card can read.
import {
  checkAssistantProposal,
  type AssistantLocationProposal,
} from "../../../../supabase/functions/shared/assistantProposals";
import {
  ProposalCardShell,
  ProposalTextField,
} from "./ProposalCardShell";
import { refusedProposalName } from "./proposalRefusedName";

/**
 * The preview card for one proposed new location (ticket #408, spec
 * #251): its name, the description shared with players and the GM-only
 * details, each living in the new location's note documents when
 * applied. Apply and Dismiss while pending, and its saved state once the
 * GM has acted, so a reload shows the same card. A proposal the server
 * marked invalid, or one whose apply was refused, shows the problem and
 * no Apply.
 */
export function LocationProposalCard(props: {
  proposal: AssistantProposalDocument;
  onApply?: () => void;
  onDismiss?: () => void;
  applying?: boolean;
  /** The refusal from the latest Apply attempt, shown while pending. */
  applyProblem?: string | null;
}) {
  const { proposal, onApply, onDismiss, applying, applyProblem } = props;
  const checked = checkAssistantProposal(proposal.proposal);
  const item: AssistantLocationProposal | null =
    "ok" in checked && checked.proposal.kind === "location"
      ? checked.proposal
      : null;
  return (
    <ProposalCardShell
      label={"New location"}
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
          <ProposalTextField label={"Description"} text={item.description} />
          <ProposalTextField label={"GM details"} text={item.gmDetails} />
        </>
      )}
    </ProposalCardShell>
  );
}
