import { useRef, useState } from "react";
import { saveBuilderProposalState } from "api-calls/builder/saveBuilderProposalState";
import type {
  BuilderMessageWithId,
  BuilderProposalState,
} from "api-calls/builder/_builder.type";
import { applyRulesetChange } from "api-calls/rulesets/applyRulesetChange";
import { dataswornPackageProblem } from "data/mountedRulesets";
import {
  applyChange,
  recordedChange,
  type RulesetChange,
  type RulesetContent,
  type RulesetSettings,
} from "../../../../supabase/functions/shared/rulesetChanges";
import { withReference } from "components/shared/Conversation/conversationFailure";
import { toBuilderFailure } from "./builderFailure";
import { asRecord } from "./asRecord";

/** The ruleset snapshot an applied proposal leaves behind (#321). */
export interface AppliedRulesetSnapshot {
  content: RulesetContent;
  settings: RulesetSettings;
  updatedAt: string;
}

/**
 * The proposal a saved message carries (#319): the change it saved,
 * plus the server's problem for an invalid one and the before
 * recorded when it was applied (#593). A proposal saved in
 * any other shape is read as the change itself, so the card refuses
 * what it cannot read instead of the conversation area throwing.
 */
export function savedProposalOf(
  message: BuilderMessageWithId
): { change: unknown; problem?: string; before?: unknown } | null {
  if (message.proposal === null || message.proposal === undefined) {
    return null;
  }
  const saved = asRecord(message.proposal);
  if (saved && "change" in saved) {
    const problem =
      typeof saved.problem === "string" && saved.problem.trim().length > 0
        ? saved.problem
        : undefined;
    // The before recorded when the proposal was applied (#593), so
    // an applied remove's card still previews what it removed.
    const recorded = "before" in saved ? { before: saved.before } : {};
    return { change: saved.change, ...(problem ? { problem } : {}), ...recorded };
  }
  return { change: message.proposal };
}

/**
 * The builder's fixed failure text with its reference, for a failure
 * that carries no wording of its own to show (#592): Dismiss shows
 * it directly, and `refusalText` shows it for every failure that is
 * not a database refusal.
 */
function builderFailureText(error: unknown): string {
  const failure = toBuilderFailure(error);
  return withReference(failure.message, failure.ref);
}

/**
 * The wording of an apply refusal for the card: the database error's
 * own message -- naming the stale ruleset, say -- which the apply
 * call carries through for exactly this (#320), or the builder's
 * fixed failure text with its reference for any other failure
 * (#592), as Dismiss already shows. A database refusal is the
 * PostgREST error the apply call throws: a non-Error object whose
 * `code` is the refusal's SQLSTATE. A network failure arrives in
 * the same plain-object shape but with an empty code (postgrest-js
 * builds it client-side), and any other thrown error carries no
 * SQLSTATE at all; neither reaches the screen in its own wording.
 * Shared with the ruleset view's undo refusals (#322), which are
 * worded the same way.
 */
export function refusalText(error: unknown): string {
  if (!(error instanceof Error)) {
    const record = asRecord(error);
    const message = record?.message;
    const code = record?.code;
    if (
      typeof message === "string" &&
      message.trim().length > 0 &&
      typeof code === "string" &&
      code.trim().length > 0
    ) {
      return message;
    }
  }
  return builderFailureText(error);
}

/**
 * The refusal and in-flight state every builder proposal card's
 * actions share (#321, #379), and the one Dismiss both cards use:
 * the latest refusal per proposal message, shown on its card while
 * it stays pending and cleared when an attempt lands, plus the set
 * of proposals with an apply or dismiss in flight, so a second
 * click on the same card cannot start a duplicate attempt.
 *
 * Dismissing only saves the dismissed state; the proposed content
 * is untouched either way. A failed save shows as the card's
 * problem (the builder's fixed failure wording with its
 * reference, as elsewhere in this area) and the proposal stays
 * pending.
 */
export function useProposalActionState(args: {
  showProposalState: (messageId: string, state: BuilderProposalState) => void;
}) {
  const { showProposalState } = args;
  const [proposalProblems, setProposalProblems] = useState<
    Record<string, string>
  >({});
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

  return {
    proposalProblems,
    setProposalProblems,
    proposalBusyRef,
    setProposalProblem,
    clearProposalProblem,
    dismissProposal,
  };
}

/**
 * The proposal-card actions the builder conversation area hosts
 * (#321): Apply runs the change module on the snapshot the cards
 * were computed against and calls the creator-only apply function
 * (#320) with that snapshot's `updated_at` and the proposal's
 * message id, so the change and the card's applied state save
 * together; Dismiss saves the dismissed state. Either way the
 * caller shows the landed state at once through
 * `showProposalState`. A refusal shows on the card (in
 * `proposalProblems`, while the proposal stays pending) and saves
 * nothing; a refused apply asks the page to refresh its snapshot,
 * so the card's retry runs against the ruleset as it now stands
 * instead of resending the stale timestamp the database refused.
 *
 * The actions are recreated on every render, like the functions
 * they replaced in the area, so a retry always computes against
 * the snapshot props the page currently passes.
 */
export function useProposalActions(args: {
  rulesetId: string;
  rulesetContent: RulesetContent;
  rulesetSettings: RulesetSettings;
  rulesetUpdatedAt: string;
  onRulesetApplied?: (applied: AppliedRulesetSnapshot) => void;
  refreshRulesetSnapshot?: () => Promise<AppliedRulesetSnapshot | null>;
  showProposalState: (messageId: string, state: BuilderProposalState) => void;
}) {
  const {
    rulesetId,
    rulesetContent,
    rulesetSettings,
    rulesetUpdatedAt,
    onRulesetApplied,
    refreshRulesetSnapshot,
    showProposalState,
  } = args;
  const {
    proposalProblems,
    setProposalProblems,
    proposalBusyRef,
    setProposalProblem,
    dismissProposal,
  } = useProposalActionState({ showProposalState });

  // Applying runs the change module on the snapshot the cards were
  // computed against and calls the creator-only apply function with
  // that snapshot's updated_at and this message's id: the function
  // refuses a stale snapshot (the ruleset changed meanwhile) and
  // otherwise writes the content, records the change and marks the
  // proposal applied together. A refusal shows on the card and
  // saves nothing -- the proposal stays pending.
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
    const change = saved.change as RulesetChange;
    const result = applyChange(
      { content: rulesetContent, settings: rulesetSettings },
      change,
      (changed) => dataswornPackageProblem(changed)
    );
    if ("refused" in result) {
      setProposalProblem(message.id, result.refused);
      return;
    }
    proposalBusyRef.current.add(message.id);
    try {
      const applied = await applyRulesetChange({
        rulesetId,
        content: result.content,
        settings: result.settings,
        // A remove records the position its object occupied, so
        // undoing it restores the object there (#322, decision #328);
        // every other change records as proposed.
        change: recordedChange(change, result.beforeIndex),
        before: result.before,
        after: result.after,
        expectedUpdatedAt: rulesetUpdatedAt,
        proposalMessageId: message.id,
      });
      onRulesetApplied?.({
        content: result.content,
        settings: result.settings,
        updatedAt: applied.updatedAt,
      });
      // The snapshot just moved, so every other card's refusal --
      // computed against the old one -- no longer describes the
      // ruleset; clear them all rather than leaving stale wording
      // on screen.
      setProposalProblems({});
      showProposalState(message.id, "applied");
    } catch (error) {
      const text = refusalText(error);
      // A refusal may mean the ruleset changed under this page (the
      // database refused this snapshot's updated_at). Refresh the
      // page-owned snapshot so a retry runs the change module and
      // the apply function against the ruleset as it now stands,
      // instead of resending the same stale timestamp forever. The
      // refresh is best-effort: a failed or unchanged refresh leaves
      // this refusal showing and the other cards' refusals alone.
      // When the snapshot moved, those other refusals were written
      // against the old one, so only this card's is kept.
      let refreshed: AppliedRulesetSnapshot | null = null;
      try {
        refreshed = (await refreshRulesetSnapshot?.()) ?? null;
      } catch {
        refreshed = null;
      }
      if (refreshed && refreshed.updatedAt !== rulesetUpdatedAt) {
        setProposalProblems({ [message.id]: text });
      } else {
        setProposalProblem(message.id, text);
      }
    } finally {
      proposalBusyRef.current.delete(message.id);
    }
  };

  return { proposalProblems, applyProposal, dismissProposal };
}
