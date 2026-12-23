import { useRef, useState } from "react";
import { applyPlaysetProposal } from "api-calls/builder/applyPlaysetProposal";
import { saveBuilderProposalState } from "api-calls/builder/saveBuilderProposalState";
import type {
  BuilderMessageWithId,
  BuilderProposalState,
} from "api-calls/builder/_builder.type";
import { checkPlaysetProposal } from "../../../../supabase/functions/shared/playsetProposals";
import { withReference } from "components/shared/Conversation/conversationFailure";
import { toBuilderFailure } from "pages/Rulesets/RulesetBuilderPage/builderFailure";
import {
  savedProposalOf,
  refusalText,
} from "pages/Rulesets/RulesetBuilderPage/useProposalActions";

/**
 * The playset proposal-card actions the builder conversation area
 * hosts (#379): Apply checks the saved proposal with the shared
 * shape check (#378) and calls the creator-only apply function
 * through `applyPlaysetProposal`, which converts the proposal's
 * Markdown notes to Yjs note content and writes the item, its GM
 * details, both notes and their contents, and the applied state
 * together (decision #330); Dismiss saves the dismissed state.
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
  // The latest refusal per proposal message, shown on its card while
  // it stays pending; cleared when an attempt lands.
  const [proposalProblems, setProposalProblems] = useState<
    Record<string, string>
  >({});
  // Proposals with an apply or dismiss in flight, so a second click
  // on the same card cannot start a duplicate attempt.
  const proposalBusyRef = useRef<Set<string>>(new Set());

  const setProposalProblem = (messageId: string, problem: string): void => {
    setProposalProblems((previous) => ({ ...previous, [messageId]: problem }));
  };

  const clearProposalProblem = (messageId: string): void => {
    setProposalProblems((previous) => {
      if (!(messageId in previous)) {
        return previous;
      }
      const next = { ...previous };
      delete next[messageId];
      return next;
    });
  };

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

  const dismissProposal = async (
    message: BuilderMessageWithId
  ): Promise<void> => {
    if (proposalBusyRef.current.has(message.id)) {
      return;
    }
    proposalBusyRef.current.add(message.id);
    try {
      await saveBuilderProposalState({
        messageId: message.id,
        state: "dismissed",
      });
      clearProposalProblem(message.id);
      showProposalState(message.id, "dismissed");
    } catch (error) {
      const failure = toBuilderFailure(error);
      setProposalProblem(
        message.id,
        withReference(failure.message, failure.ref)
      );
    } finally {
      proposalBusyRef.current.delete(message.id);
    }
  };

  return { proposalProblems, applyProposal, dismissProposal };
}
