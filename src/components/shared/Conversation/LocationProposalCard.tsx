import { Typography } from "@mui/material";
import type { AssistantProposalDocument } from "api-calls/assistant/assistantProposals";
// The proposal shape check is shared with the server function (ticket
// #407): the card reads a saved proposal field for field through the
// same check the server saved it with, so a proposal saved pending is a
// proposal the card can read.
import {
  checkAssistantProposal,
  LOCATION_EDIT_FIELDS,
  type AssistantLocationEditField,
  type AssistantLocationEditProposal,
  type AssistantLocationProposal,
} from "../../../../supabase/functions/shared/assistantProposals";
import {
  ProposalCardShell,
  ProposalEditPreview,
  ProposalTextField,
  type ChangedFieldRow,
} from "./ProposalCardShell";
import { refusedProposalName } from "./proposalRefusedName";

/** The changed-field labels a location edit preview lists (#419). */
const LOCATION_EDIT_FIELD_LABELS: Record<AssistantLocationEditField, string> = {
  name: "Name",
  description: "Description",
  gmDetails: "GM details",
};

/**
 * The preview card for one proposed new location (ticket #408, spec
 * #251) or one proposed edit to an existing location (#419): a new
 * location shows its name, the description shared with players and the
 * GM-only details; an edit previews each changed field beside its
 * current value. Apply and Dismiss while pending, and its saved state
 * once the GM has acted, so a reload shows the same card. A proposal
 * the server marked invalid, or one whose apply was refused, shows the
 * problem and no Apply.
 */
export function LocationProposalCard(props: {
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
  const newItem: AssistantLocationProposal | null =
    item && item.kind === "location" ? item : null;
  const edit: AssistantLocationEditProposal | null =
    item && item.kind === "location-edit" ? item : null;
  const isEdit = proposal.kind === "location-edit";
  const editRows: ChangedFieldRow[] =
    edit === null
      ? []
      : LOCATION_EDIT_FIELDS.filter(
          (field) => edit.changes[field] !== undefined
        ).map((field) => ({
          label: LOCATION_EDIT_FIELD_LABELS[field],
          current: edit.current?.[field] ?? "",
          next: edit.changes[field] as string,
        }));
  return (
    <ProposalCardShell
      label={isEdit ? "Location edit" : "New location"}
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
          <ProposalTextField label={"Description"} text={newItem.description} />
          <ProposalTextField label={"GM details"} text={newItem.gmDetails} />
        </>
      )}
      {edit && <ProposalEditPreview name={edit.name} rows={editRows} />}
    </ProposalCardShell>
  );
}
