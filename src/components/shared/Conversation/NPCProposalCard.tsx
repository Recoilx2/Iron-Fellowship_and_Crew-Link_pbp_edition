import { Box, Stack, Typography } from "@mui/material";
import type { AssistantProposalDocument } from "api-calls/assistant/assistantProposals";
// The proposal shape check is shared with the server function (ticket
// #407): the card reads a saved proposal field for field through the
// same check the server saved it with, so a proposal saved pending is a
// proposal the card can read.
import {
  checkAssistantProposal,
  NPC_EDIT_FIELDS,
  type AssistantNPCEditField,
  type AssistantNPCEditProposal,
} from "../../../../supabase/functions/shared/assistantProposals";
import { ProposalCardShell } from "./ProposalCardShell";
import { refusedProposalName } from "./proposalRefusedName";

/** The changed-field labels an NPC edit preview lists (#418). */
const NPC_EDIT_FIELD_LABELS: Record<AssistantNPCEditField, string> = {
  name: "Name",
  pronouns: "Pronouns",
  species: "Species",
  voice: "Voice",
  rank: "Rank",
  callsign: "Callsign",
  notes: "Notes",
  gmNotes: "GM notes",
};

/**
 * The changed-fields preview of an NPC edit (#418): the NPC's name and
 * each changed field with its current value beside the proposed one.
 * Fields the edit does not name are not listed. A current value the
 * server did not save (an older proposal) reads as none.
 */
function NPCEditPreview({ edit }: { edit: AssistantNPCEditProposal }) {
  const fields = NPC_EDIT_FIELDS.filter(
    (field) => edit.changes[field] !== undefined
  );
  return (
    <Box>
      <Typography variant={"subtitle2"}>{edit.name}</Typography>
      {fields.map((field) => {
        const current = edit.current?.[field];
        return (
          <Box key={field} sx={{ mt: 0.5 }}>
            <Typography variant={"caption"} color={"text.secondary"}>
              {NPC_EDIT_FIELD_LABELS[field]}
            </Typography>
            <Stack direction={"row"} spacing={1} alignItems={"baseline"}>
              <Typography
                variant={"body2"}
                sx={{ flex: 1, whiteSpace: "pre-wrap" }}
              >
                {current && current.trim() ? current : "—"}
              </Typography>
              <Typography variant={"body2"} color={"text.secondary"}>
                {"→"}
              </Typography>
              <Typography
                variant={"body2"}
                sx={{ flex: 1, whiteSpace: "pre-wrap" }}
              >
                {edit.changes[field]}
              </Typography>
            </Stack>
          </Box>
        );
      })}
    </Box>
  );
}

/**
 * The preview card for one proposed new NPC (ticket #407, spec #251) or
 * one proposed edit to an existing NPC (#418), through the shared
 * proposal card shell: a preview of what the assistant proposed, with
 * Apply and Dismiss while it is pending, and its saved state once the
 * GM has acted — applied (or applied automatically, the flag a later
 * ticket's auto-apply sets) or dismissed — so a reload shows the same
 * card. An edit previews each changed field beside its current value.
 *
 * A proposal the server marked invalid, or one whose apply was refused,
 * shows the problem and no Apply. The card itself writes nothing:
 * Apply and Dismiss are the host's callbacks.
 */
export function NPCProposalCard(props: {
  proposal: AssistantProposalDocument;
  onApply?: () => void;
  onDismiss?: () => void;
  applying?: boolean;
  /** The refusal from the latest Apply attempt, shown while pending. */
  applyProblem?: string | null;
}) {
  const { proposal, onApply, onDismiss, applying = false, applyProblem } = props;
  const checked = checkAssistantProposal(proposal.proposal);
  const item = "ok" in checked ? checked.proposal : null;
  const isEdit = proposal.kind === "npc-edit";

  return (
    <ProposalCardShell
      label={isEdit ? "NPC edit" : "New NPC"}
      proposal={proposal}
      readable={item !== null && (item.kind === "npc" || item.kind === "npc-edit")}
      refusedName={refusedProposalName(proposal.proposal, "name")}
      onApply={onApply}
      onDismiss={onDismiss}
      applying={applying}
      applyProblem={applyProblem}
    >
      {item?.kind === "npc" && (
        <Box>
          <Typography variant={"subtitle2"}>{item.name}</Typography>
          <Typography variant={"caption"} color={"text.secondary"}>
            Voice
          </Typography>
          <Typography variant={"body2"} sx={{ whiteSpace: "pre-wrap" }}>
            {item.voice}
          </Typography>
        </Box>
      )}
      {item?.kind === "npc-edit" && <NPCEditPreview edit={item} />}
    </ProposalCardShell>
  );
}
