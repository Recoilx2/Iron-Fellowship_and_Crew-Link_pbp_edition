import { Dialog } from "@mui/material";
import { OracleTableSimpleForm } from "./OracleTableSimpleForm";
import type {
  OracleTableFormChoices,
  OracleTableFormDraft,
} from "./OracleTableFormTypes";

export interface OracleTableDialogProps {
  open: boolean;
  onClose: () => void;
  /** The table being edited, or undefined to add a new one. */
  draft?: OracleTableFormDraft;
  /** The choices the pickers offer. */
  choices: OracleTableFormChoices;
  /** Resolves when the table is stored, rejects with a refusal the form shows. */
  onSave: (draft: OracleTableFormDraft) => Promise<void>;
}

export function OracleTableDialog(props: OracleTableDialogProps) {
  const { open, onClose, draft, choices, onSave } = props;

  return (
    <Dialog open={open} onClose={onClose}>
      <OracleTableSimpleForm
        draft={draft}
        choices={choices}
        onSave={onSave}
        onClose={onClose}
      />
    </Dialog>
  );
}
