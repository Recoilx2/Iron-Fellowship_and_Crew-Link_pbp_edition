import { Typography } from "@mui/material";
import type { AssistantProposalDocument } from "api-calls/assistant/assistantProposals";
import {
  checkAssistantProposal,
  LORE_EDIT_FIELDS,
  type AssistantLoreEditField,
  type AssistantLoreEditProposal,
  type AssistantLoreProposal,
} from "../../../../supabase/functions/shared/assistantProposals";
import {
  ProposalCardShell,
  ProposalEditPreview,
  ProposalTextField,
  type ChangedFieldRow,
} from "./ProposalCardShell";
import { refusedProposalName } from "./proposalRefusedName";

/** The changed-field labels a lore edit preview lists (#419). */
const LORE_EDIT_FIELD_LABELS: Record<AssistantLoreEditField, string> = {
  name: "Name",
  text: "Text",
};

/**
 * The preview card for one proposed new lore entry (ticket #408, spec
 * #251) or one proposed edit to an existing entry (#419): a new entry
 * shows its name and text; an edit previews each changed field beside
 * its current value. Apply and Dismiss while pending, and its saved
 * state once the GM has acted, so a reload shows the same card. A
 * proposal the server marked invalid, or one whose apply was refused,
 * shows the problem and no Apply.
 */
export function LoreProposalCard(props: {
  proposal: AssistantProposalDocument;
  onApply?: () => void;
  onDismiss?: () => void;
  applying?: boolean;
  /** The refusal from the latest Apply attempt, shown while pending. */
  applyProblem?: string | null;
}) {
  const { proposal, onApply, onDismiss, applying, applyProblem } = props;
  const checked = checkAssistantProposal(proposal.proposal);
  const item = "ok" in checked ? checked.proposal : null;
  const newItem: AssistantLoreProposal | null =
    item && item.kind === "lore" ? item : null;
  const edit: AssistantLoreEditProposal | null =
    item && item.kind === "lore-edit" ? item : null;
  const isEdit = proposal.kind === "lore-edit";
  const editRows: ChangedFieldRow[] =
    edit === null
      ? []
      : LORE_EDIT_FIELDS.filter(
          (field) => edit.changes[field] !== undefined
        ).map((field) => ({
          label: LORE_EDIT_FIELD_LABELS[field],
          current: edit.current?.[field] ?? "",
          next: edit.changes[field] as string,
        }));
  return (
    <ProposalCardShell
      label={isEdit ? "Lore edit" : "New lore entry"}
      proposal={proposal}
      readable={newItem !== null || edit !== null}
      refusedName={refusedProposalName(proposal.proposal)}
      onApply={onApply}
      onDismiss={onDismiss}
      applying={applying}
      applyProblem={applyProblem}
    >
      {newItem && (
        <>
          <Typography variant={"subtitle2"}>{newItem.name}</Typography>
          <ProposalTextField label={"Text"} text={newItem.text} />
        </>
      )}
      {edit && <ProposalEditPreview name={edit.name} rows={editRows} />}
    </ProposalCardShell>
  );
}
