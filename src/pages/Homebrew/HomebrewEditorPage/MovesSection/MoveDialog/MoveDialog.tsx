import type { ReactNode } from "react";
import { MoveDialogForm } from "./MoveDialogForm";
import type { MoveFormChoices, MoveFormDraft } from "./MoveFormTypes";

export interface MoveDialogProps {
  open: boolean;
  onClose: () => void;
  /** The frame's title; defaults to "Edit <label>" or "Create Move". */
  title?: string;
  /** Shown first in the form, above every field (a ruleset's usage notice). */
  notice?: ReactNode;
  /** The move being edited, or undefined to add a new one. */
  draft?: MoveFormDraft;
  /** The choices the pickers offer. */
  choices: MoveFormChoices;
  /** Ids of moves that already exist, for the duplicate-label check. */
  existingMoveIds?: string[];
  /** Resolves when the move is stored, rejects with a refusal the form shows. */
  onSave: (draft: MoveFormDraft) => Promise<void>;
}

/**
 * The move form in the shared form frame (#737): a centred dialog on
 * desktop, full screen on a phone, Cancel and Save always in view. The
 * form itself (#718) knows nothing about where the move is stored.
 */
export function MoveDialog(props: MoveDialogProps) {
  const { open, onClose, title, notice, draft, choices, existingMoveIds, onSave } =
    props;

  return (
    <MoveDialogForm
      open={open}
      title={title}
      notice={notice}
      draft={draft}
      choices={choices}
      existingMoveIds={existingMoveIds}
      onSave={onSave}
      onCancel={onClose}
    />
  );
}
