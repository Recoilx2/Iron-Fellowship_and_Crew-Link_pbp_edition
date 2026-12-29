import type { AssistantProposalDocument } from "api-calls/assistant/assistantProposals";
import { NPCProposalCard } from "./NPCProposalCard";
import { LocationProposalCard } from "./LocationProposalCard";
import { LoreProposalCard } from "./LoreProposalCard";
import { NoteProposalCard } from "./NoteProposalCard";
import { PostDraftCard } from "./PostDraftCard";

/**
 * The proposal card switch (ticket #407, spec #251): one proposal in,
 * the card for its kind out. Every later proposal kind (#409's post
 * drafts), the auto-apply flag (#412) and the edit proposals (#418,
 * #419) render through this switch, so a new kind adds its card here
 * and nowhere else — no migration of its own. The NPC card serves both
 * the new-NPC kind and the NPC-edit kind (#418), which previews the
 * changed fields; the text-item kinds (#408) each have their own card,
 * which likewise serves its edit kind (#419).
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
    case "location":
    case "location-edit":
      return (
        <LocationProposalCard
          proposal={proposal}
          onApply={onApply ? () => onApply(proposal) : undefined}
          onDismiss={onDismiss ? () => onDismiss(proposal) : undefined}
          applying={applying}
          applyProblem={applyProblem}
        />
      );
    case "lore":
    case "lore-edit":
      return (
        <LoreProposalCard
          proposal={proposal}
          onApply={onApply ? () => onApply(proposal) : undefined}
          onDismiss={onDismiss ? () => onDismiss(proposal) : undefined}
          applying={applying}
          applyProblem={applyProblem}
        />
      );
    case "note":
    case "note-edit":
      return (
        <NoteProposalCard
          proposal={proposal}
          onApply={onApply ? () => onApply(proposal) : undefined}
          onDismiss={onDismiss ? () => onDismiss(proposal) : undefined}
          applying={applying}
          applyProblem={applyProblem}
        />
      );
    case "post-draft":
      return (
        <PostDraftCard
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
