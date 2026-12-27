import type { AssistantProposalDocument } from "api-calls/assistant/assistantProposals";
import { NPCProposalCard } from "./NPCProposalCard";

/**
 * The proposal card switch (ticket #407, spec #251): one proposal in,
 * the card for its kind out. Every later proposal kind (#408's
 * locations, lore and notes, #409's post drafts), the auto-apply flag
 * (#412) and the edit proposals (#418, #419) render through this
 * switch, so a new kind adds its card here and nowhere else — no
 * migration of its own. The NPC card serves both the new-NPC kind and
 * the NPC-edit kind (#418), which previews the changed fields.
 *
 * A kind with no card yet renders nothing rather than a broken card.
 */
export function ProposalCardSwitch(props: {
  proposal: AssistantProposalDocument;
  onApply?: (proposal: AssistantProposalDocument) => void;
  onDismiss?: (proposal: AssistantProposalDocument) => void;
  applying?: boolean;
  /** The refusal from the latest Apply attempt, shown while pending. */
  applyProblem?: string | null;
}) {
  const { proposal, onApply, onDismiss, applying, applyProblem } = props;
  switch (proposal.kind) {
    case "npc":
    case "npc-edit":
      return (
        <NPCProposalCard
          proposal={proposal}
          onApply={onApply ? () => onApply(proposal) : undefined}
          onDismiss={onDismiss ? () => onDismiss(proposal) : undefined}
          applying={applying}
          applyProblem={applyProblem}
        />
      );
    default:
      return null;
  }
}
