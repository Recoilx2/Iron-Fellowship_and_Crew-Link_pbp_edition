import {
  applyPlaysetProposal,
  isPlaysetProposalRefusal,
  type PlaysetProposalApplyItem,
} from "api-calls/builder/applyPlaysetProposal";
import {
  copyBuilderImageToPlaysetImage,
  removePlaysetImageFile,
} from "api-calls/playsets/playsetImages";
import { saveBuilderProposalEdit } from "api-calls/builder/saveBuilderProposalEdit";
import type {
  BuilderMessageWithId,
  BuilderProposalState,
} from "api-calls/builder/_builder.type";
import {
  checkPlaysetProposal,
  type PlaysetProposal,
} from "../../../../supabase/functions/shared/playsetProposals";
import {
  savedProposalOf,
  refusalText,
  useProposalActionState,
} from "pages/Rulesets/RulesetBuilderPage/useProposalActions";

/**
 * The proposal a playset card shows and Apply sends (#381): the
 * creator's saved edited version when the message carries one,
 * otherwise the proposal as the builder saved it.
 */
export function effectivePlaysetProposalOf(
  message: BuilderMessageWithId
): { change: unknown; problem?: string } | null {
  const saved = savedProposalOf(message);
  if (!saved) {
    return null;
  }
  if (message.editedProposal !== null && message.editedProposal !== undefined) {
    return { ...saved, change: message.editedProposal };
  }
  return saved;
}

/**
 * The playset proposal-card actions the builder conversation area
 * hosts (#379): Apply checks the saved proposal with the shared
 * shape check (#378) and calls the creator-only apply function
 * through `applyPlaysetProposal`, which converts the proposal's
 * Markdown notes to Yjs note content and writes the item, its GM
 * details, both notes and their contents, and the applied state
 * together (decision #330). The apply function writes NPC,
 * location and lore proposals (#379) and random table, plot step
 * and introduction proposals (#380).
 * Dismiss saves the dismissed state. Edit (#381) saves the creator's
 * edited version beside the original, so a reload shows it and
 * Apply sends it instead.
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
  showEditedProposal: (messageId: string, editedProposal: unknown) => void;
  /** The creator and playset a location proposal's named map image is copied between (#383). */
  uid?: string;
  playsetId?: string;
  /**
   * Called after an apply lands (#752), so the page can re-read what
   * the adventure holds for its contents panel.
   */
  onApplied?: () => void;
}) {
  const { showProposalState, showEditedProposal, uid, playsetId, onApplied } =
    args;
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
    const saved = effectivePlaysetProposalOf(message);
    if (!saved) {
      return;
    }
    const checked = checkPlaysetProposal(saved.change);
    if (!("proposal" in checked)) {
      setProposalProblem(message.id, checked.problem);
      return;
    }
    proposalBusyRef.current.add(message.id);
    // The copied map image's home, set once the copy starts (#383).
    // It is removed again only when the failure is known to come
    // before any write: the copy itself failing, or the apply
    // returning a refusal (#673). After any other apply failure the
    // outcome is unknown — the location may already exist pointing
    // at the copy — so the copy stays where it is.
    let copiedImage:
      | { playsetId: string; itemId: string; filename: string }
      | undefined;
    let applyStarted = false;
    try {
      // A location naming an uploaded map image (#383): copy the
      // image into `playset-images` first, under a generated id
      // the apply then writes the location with, so a vanished
      // image refuses here and leaves the proposal pending.
      let item: PlaysetProposalApplyItem = checked.proposal;
      if (
        item.kind === "location" &&
        item.mapBackgroundImageFilename?.trim()
      ) {
        if (!uid || !playsetId) {
          throw new Error(
            "The uploaded map image is no longer available, so this location cannot be applied."
          );
        }
        const filename = item.mapBackgroundImageFilename.trim();
        const locationId = crypto.randomUUID();
        copiedImage = { playsetId, itemId: locationId, filename };
        await copyBuilderImageToPlaysetImage({
          uid,
          playsetId,
          itemId: locationId,
          filename,
        });
        item = { ...item, id: locationId, mapBackgroundImageFilename: filename };
      }
      applyStarted = true;
      await applyPlaysetProposal({
        proposalMessageId: message.id,
        item,
      });
      clearProposalProblem(message.id);
      showProposalState(message.id, "applied");
      onApplied?.();
    } catch (error) {
      if (
        copiedImage &&
        (!applyStarted || isPlaysetProposalRefusal(error))
      ) {
        await removePlaysetImageFile(
          copiedImage.playsetId,
          copiedImage.itemId,
          copiedImage.filename
        ).catch(() => undefined);
      }
      setProposalProblem(message.id, refusalText(error));
    } finally {
      proposalBusyRef.current.delete(message.id);
    }
  };

  /**
   * Saves the creator's edited version (#381) on the proposal's
   * message and shows it on the card at once through
   * `showEditedProposal`, ahead of any read-back, because the saved
   * edit is already in the database. A refusal shows on the card
   * while the proposal stays pending and is rethrown, so the edit
   * form stays open showing why; nothing is saved then beyond what
   * the database itself refused.
   */
  const saveEditedProposal = async (
    message: BuilderMessageWithId,
    edited: PlaysetProposal
  ): Promise<void> => {
    if (proposalBusyRef.current.has(message.id)) {
      // Unlike Apply and Dismiss, a silent return here would close
      // the edit form as though the edit had saved; refuse instead,
      // so the form stays open showing why nothing was saved.
      throw new Error("Another proposal action is already in progress.");
    }
    proposalBusyRef.current.add(message.id);
    try {
      await saveBuilderProposalEdit({
        messageId: message.id,
        editedProposal: edited,
      });
      clearProposalProblem(message.id);
      showEditedProposal(message.id, edited);
    } catch (error) {
      setProposalProblem(message.id, refusalText(error));
      throw error;
    } finally {
      proposalBusyRef.current.delete(message.id);
    }
  };

  return {
    proposalProblems,
    applyProposal,
    dismissProposal,
    saveEditedProposal,
  };
}
