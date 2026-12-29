import { Typography } from "@mui/material";
import type { AssistantProposalDocument } from "api-calls/assistant/assistantProposals";
import {
  checkAssistantProposal,
  NOTE_EDIT_FIELDS,
  type AssistantNoteEditField,
  type AssistantNoteEditProposal,
  type AssistantNoteProposal,
} from "../../../../supabase/functions/shared/assistantProposals";
import {
  ProposalCardShell,
  ProposalEditPreview,
  ProposalTextField,
  type ChangedFieldRow,
} from "./ProposalCardShell";
import { refusedProposalName } from "./proposalRefusedName";

/** The changed-field labels a note edit preview lists (#419). */
const NOTE_EDIT_FIELD_LABELS: Record<AssistantNoteEditField, string> = {
  name: "Title",
  body: "Body",
  shared: "Shared",
};

/** How a note's shared flag reads in a preview (#419). */
function sharedLabel(shared: boolean | undefined): string {
  return shared === true ? "Shared with players" : "GM-only";
}

/**
 * The preview card for one proposed new campaign note (ticket #408,
 * spec #251) or one proposed edit to an existing note (#419): a new
 * note shows its title, its body and whether it is GM-only — the
 * default — or shared with players; an edit previews each changed
 * field beside its current value. Apply and Dismiss while pending, and
 * its saved state once the GM has acted, so a reload shows the same
 * card. A proposal the server marked invalid, or one whose apply was
 * refused, shows the problem and no Apply.
 */
export function NoteProposalCard(props: {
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
  const newItem: AssistantNoteProposal | null =
    item && item.kind === "note" ? item : null;
  const edit: AssistantNoteEditProposal | null =
    item && item.kind === "note-edit" ? item : null;
  const isEdit = proposal.kind === "note-edit";
  const editRows: ChangedFieldRow[] =
    edit === null
      ? []
      : NOTE_EDIT_FIELDS.filter(
          (field) => edit.changes[field] !== undefined
        ).map((field) => {
          if (field === "shared") {
            return {
              label: NOTE_EDIT_FIELD_LABELS[field],
              current: sharedLabel(edit.current?.shared),
              next: sharedLabel(edit.changes.shared),
            };
          }
          return {
            label: NOTE_EDIT_FIELD_LABELS[field],
            current: (edit.current?.[field] as string | undefined) ?? "",
            next: edit.changes[field] as string,
          };
        });
  return (
    <ProposalCardShell
      label={isEdit ? "Note edit" : "New note"}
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
          <Typography variant={"caption"} color={"text.secondary"}>
            {newItem.shared === true ? "Shared with players" : "GM-only"}
          </Typography>
          <ProposalTextField label={"Body"} text={newItem.body} />
        </>
      )}
      {edit && <ProposalEditPreview name={edit.name} rows={editRows} />}
    </ProposalCardShell>
  );
}
