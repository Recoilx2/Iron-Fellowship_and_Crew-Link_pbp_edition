import { Alert, Box, Button, Chip, Stack, Typography } from "@mui/material";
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

/**
 * A lenient read of the payload's name, for the states whose payload
 * did not pass the check (invalid, failed): the GM still sees which
 * proposal was refused, beside the problem.
 */
function proposedName(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return null;
  }
  const name = (payload as Record<string, unknown>).name;
  return typeof name === "string" && name.trim() ? name : null;
}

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
    <Box sx={{ mt: 0.5 }}>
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
 * one proposed edit to an existing NPC (#418), reusing the outline
 * revision pattern: a preview of what the assistant proposed, with Apply
 * and Dismiss while it is pending, and its saved state once the GM has
 * acted — applied (or applied automatically, the flag a later ticket's
 * auto-apply sets) or dismissed — so a reload shows the same card. An
 * edit previews each changed field beside its current value.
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
  const refusedName = proposedName(proposal.proposal);
  const isEdit = proposal.kind === "npc-edit";

  return (
    <Box
      component={"section"}
      sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1, mt: 1 }}
      aria-label={"Assistant proposal"}
    >
      <Stack
        direction={"row"}
        spacing={1}
        alignItems={"center"}
        sx={{ flexWrap: "wrap" }}
      >
        <Typography
          variant={"caption"}
          color={"text.secondary"}
          sx={{ textTransform: "uppercase" }}
        >
          {isEdit ? "NPC edit" : "New NPC"}
        </Typography>
        {proposal.state === "applied" && (
          <Chip
            size={"small"}
            label={proposal.appliedAutomatically ? "Applied automatically" : "Applied"}
          />
        )}
        {proposal.state === "dismissed" && (
          <Chip size={"small"} label={"Dismissed"} />
        )}
        {proposal.state === "sent" && <Chip size={"small"} label={"Sent"} />}
      </Stack>
      {proposal.state === "invalid" || proposal.state === "failed" ? (
        <>
          {refusedName && (
            <Typography variant={"subtitle2"} sx={{ mt: 0.5 }}>
              {refusedName}
            </Typography>
          )}
          <Alert severity={"error"} sx={{ mt: 1 }}>
            {proposal.problem?.trim()
              ? proposal.problem
              : "The assistant's check refused this proposal."}
          </Alert>
        </>
      ) : item && item.kind === "npc" ? (
        <Box sx={{ mt: 0.5 }}>
          <Typography variant={"subtitle2"}>{item.name}</Typography>
          <Typography variant={"caption"} color={"text.secondary"}>
            Voice
          </Typography>
          <Typography variant={"body2"} sx={{ whiteSpace: "pre-wrap" }}>
            {item.voice}
          </Typography>
        </Box>
      ) : item && item.kind === "npc-edit" ? (
        <NPCEditPreview edit={item} />
      ) : (
        <Alert severity={"error"} sx={{ mt: 1 }}>
          {"problem" in checked
            ? checked.problem
            : "This proposal cannot be read."}
        </Alert>
      )}
      {proposal.state === "pending" && applyProblem?.trim() && (
        <Alert severity={"error"} sx={{ mt: 1 }}>
          {applyProblem}
        </Alert>
      )}
      {proposal.state === "pending" && (onApply || onDismiss) && (
        <Stack direction={"row"} spacing={1} sx={{ mt: 1 }}>
          {onApply && item && (
            <Button
              size={"small"}
              variant={"contained"}
              disabled={applying}
              onClick={onApply}
              aria-label={"Apply proposal"}
            >
              Apply
            </Button>
          )}
          {onDismiss && (
            <Button
              size={"small"}
              disabled={applying}
              onClick={onDismiss}
              aria-label={"Dismiss proposal"}
            >
              Dismiss
            </Button>
          )}
        </Stack>
      )}
    </Box>
  );
}
