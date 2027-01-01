import type { ReactNode } from "react";
import { AssetDialogForm } from "./AssetDialogForm";
import type { AssetFormChoices, AssetFormDraft } from "./AssetFormTypes";

export interface AssetDialogProps {
  open: boolean;
  onClose: () => void;
  /** The frame's title; defaults to "Edit <label>" or "Create Asset". */
  title?: string;
  /** Shown first in the form, above every field (a ruleset's usage notice). */
  notice?: ReactNode;
  /** The asset being edited, or undefined to add a new one. */
  draft?: AssetFormDraft;
  /** The choices the form offers. */
  choices: AssetFormChoices;
  /** Resolves when the asset is stored, rejects with a refusal the form shows. */
  onSave: (draft: AssetFormDraft) => Promise<void>;
}

/**
 * The asset form in the shared form frame (#739): a centred dialog on
 * desktop, full screen on a phone, Cancel and Save always in view. The
 * form itself (#718) knows nothing about where the asset is stored.
 */
export function AssetDialog(props: AssetDialogProps) {
  const { open, onClose, title, notice, draft, choices, onSave } = props;

  return (
    <AssetDialogForm
      open={open}
      title={title}
      notice={notice}
      draft={draft}
      choices={choices}
      onSave={onSave}
      onClose={onClose}
    />
  );
}
