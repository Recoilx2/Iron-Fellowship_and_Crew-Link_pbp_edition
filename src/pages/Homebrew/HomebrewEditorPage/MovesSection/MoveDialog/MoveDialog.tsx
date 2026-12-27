import { Dialog } from "@mui/material";
import { MoveDialogForm } from "./MoveDialogForm";
import type { MoveFormChoices, MoveFormDraft } from "./MoveFormTypes";

export interface MoveDialogProps {
  open: boolean;
  onClose: () => void;
  /** The move being edited, or undefined to add a new one. */
  draft?: MoveFormDraft;
  /** The choices the pickers offer. */
  choices: MoveFormChoices;
  /** Ids of moves that already exist, for the duplicate-label check. */
  existingMoveIds?: string[];
  /** Resolves when the move is stored, rejects with a refusal the form shows. */
  onSave: (draft: MoveFormDraft) => Promise<void>;
}

export function MoveDialog(props: MoveDialogProps) {
  const { open, onClose, draft, choices, existingMoveIds, onSave } = props;

  return (
    <Dialog open={open} onClose={onClose}>
      <MoveDialogForm
        draft={draft}
        choices={choices}
        existingMoveIds={existingMoveIds}
        onSave={onSave}
        onCancel={onClose}
      />
    </Dialog>
  );
}
