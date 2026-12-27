import { Dialog } from "@mui/material";
import { AssetDialogForm } from "./AssetDialogForm";
import type { AssetFormChoices, AssetFormDraft } from "./AssetFormTypes";

export interface AssetDialogProps {
  open: boolean;
  onClose: () => void;
  /** The asset being edited, or undefined to add a new one. */
  draft?: AssetFormDraft;
  /** The choices the form offers. */
  choices: AssetFormChoices;
  /** Resolves when the asset is stored, rejects with a refusal the form shows. */
  onSave: (draft: AssetFormDraft) => Promise<void>;
}

export function AssetDialog(props: AssetDialogProps) {
  const { open, onClose, draft, choices, onSave } = props;

  return (
    <Dialog open={open} onClose={onClose} maxWidth={"md"}>
      <AssetDialogForm
        draft={draft}
        choices={choices}
        onSave={onSave}
        onClose={onClose}
      />
    </Dialog>
  );
}
