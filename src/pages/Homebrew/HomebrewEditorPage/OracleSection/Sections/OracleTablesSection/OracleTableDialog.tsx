import type { ReactNode } from "react";
import { OracleTableSimpleForm } from "./OracleTableSimpleForm";
import type {
  OracleTableFormChoices,
  OracleTableFormDraft,
} from "./OracleTableFormTypes";

export interface OracleTableDialogProps {
  open: boolean;
  onClose: () => void;
  /** The frame's title; defaults to "Edit <name>" or "Create Table". */
  title?: string;
  /** Shown first in the form, above every field (a ruleset's usage notice). */
  notice?: ReactNode;
  /** The table being edited, or undefined to add a new one. */
  draft?: OracleTableFormDraft;
  /** The choices the pickers offer. */
  choices: OracleTableFormChoices;
  /** Resolves when the table is stored, rejects with a refusal the form shows. */
  onSave: (draft: OracleTableFormDraft) => Promise<void>;
}

/**
 * The oracle table form in the shared form frame (#738): a centred dialog
 * on desktop, full screen on a phone, Cancel and Save always in view. The
 * form itself (#718) knows nothing about where the table is stored.
 */
export function OracleTableDialog(props: OracleTableDialogProps) {
  const { open, onClose, title, notice, draft, choices, onSave } = props;

  return (
    // A new draft remounts the form, whose fields are seeded once from
    // it: the homebrew editor keeps this dialog mounted and only toggles
    // `open` between tables, so without this an edit would open on the
    // previous table's (or the blank add form's) fields (#738 review).
    <OracleTableSimpleForm
      key={JSON.stringify(draft ?? null)}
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
