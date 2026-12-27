import { Typography } from "@mui/material";
import type { AssistantProposalDocument } from "api-calls/assistant/assistantProposals";
import {
  checkAssistantProposal,
  type AssistantLoreProposal,
} from "../../../../supabase/functions/shared/assistantProposals";
import {
  ProposalCardShell,
  ProposalTextField,
} from "./ProposalCardShell";
import { refusedProposalName } from "./proposalRefusedName";

/**
 * The preview card for one proposed new lore entry (ticket #408, spec
 * #251): its name and text, the text living in the new entry's note
 * document when applied. Apply and Dismiss while pending, and its saved
 * state once the GM has acted, so a reload shows the same card. A
 * proposal the server marked invalid, or one whose apply was refused,
 * shows the problem and no Apply.
 */
export function LoreProposalCard(props: {
  proposal: AssistantProposalDocument;
  onApply?: () => void;
  onDismiss?: () => void;
  applying?: boolean;
  /** The refusal from the latest Apply attempt, shown while pending. */
  applyProblem?: string | null;
}) {
  const { proposal, onApply, onDismiss, applying, applyProblem } = props;
  const checked = checkAssistantProposal(proposal.proposal);
  const item: AssistantLoreProposal | null =
    "ok" in checked && checked.proposal.kind === "lore"
      ? checked.proposal
      : null;
  return (
    <ProposalCardShell
      label={"New lore entry"}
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
          <ProposalTextField label={"Text"} text={item.text} />
        </>
      )}
    </ProposalCardShell>
  );
}
