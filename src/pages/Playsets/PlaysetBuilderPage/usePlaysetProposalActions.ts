import { applyPlaysetProposal } from "api-calls/builder/applyPlaysetProposal";
import type {
  BuilderMessageWithId,
  BuilderProposalState,
} from "api-calls/builder/_builder.type";
import { checkPlaysetProposal } from "../../../../supabase/functions/shared/playsetProposals";
import {
  savedProposalOf,
  refusalText,
  useProposalActionState,
} from "pages/Rulesets/RulesetBuilderPage/useProposalActions";
import { PLAYSET_PROPOSAL_KIND_LABELS } from "./playsetProposalKindLabels";

/**
 * The playset proposal-card actions the builder conversation area
 * hosts (#379): Apply checks the saved proposal with the shared
 * shape check (#378) and calls the creator-only apply function
 * through `applyPlaysetProposal`, which converts the proposal's
 * Markdown notes to Yjs note content and writes the item, its GM
 * details, both notes and their contents, and the applied state
 * together (decision #330). The apply function writes only NPC,
 * location and lore proposals for now (#379); a random table, plot
 * step or introduction proposal (#393) is refused here with its
 * problem named on the card until #380 extends the apply function.
 * Dismiss saves the dismissed state.
 * Either way the caller shows the landed state at once through
 * `showProposalState`, because the saved state is already in the
 * database. A refusal shows on the card (in `proposalProblems`,
 * while the proposal stays pending) and saves nothing -- the
 * card's problem is the database error's own message, as the
 * ruleset card shows (#321), and a failed Dismiss shows the
 * builder's fixed failure wording with its reference.
 */
export function usePlaysetProposalActions(args: {
  showProposalState: (messageId: string, state: BuilderProposalState) => void;
}) {
  const { showProposalState } = args;
  const {
    proposalProblems,
    proposalBusyRef,
    setProposalProblem,
    clearProposalProblem,
    dismissProposal,
  } = useProposalActionState({ showProposalState });

  const applyProposal = async (
    message: BuilderMessageWithId
  ): Promise<void> => {
    if (proposalBusyRef.current.has(message.id)) {
      return;
    }
    const saved = savedProposalOf(message);
    if (!saved) {
      return;
    }
    const checked = checkPlaysetProposal(saved.change);
    if (!("proposal" in checked)) {
      setProposalProblem(message.id, checked.problem);
      return;
    }
    if (
      checked.proposal.kind === "random-table" ||
      checked.proposal.kind === "plot-step" ||
      checked.proposal.kind === "introduction"
    ) {
      setProposalProblem(
        message.id,
        `${checked.proposal.kind === "introduction" ? "An" : "A"} ${PLAYSET_PROPOSAL_KIND_LABELS[checked.proposal.kind]} proposal cannot be applied yet.`
      );
      return;
    }
    proposalBusyRef.current.add(message.id);
    try {
      await applyPlaysetProposal({
        proposalMessageId: message.id,
        item: checked.proposal,
      });
      clearProposalProblem(message.id);
      showProposalState(message.id, "applied");
    } catch (error) {
      setProposalProblem(message.id, refusalText(error));
    } finally {
      proposalBusyRef.current.delete(message.id);
    }
  };

  return { proposalProblems, applyProposal, dismissProposal };
}
