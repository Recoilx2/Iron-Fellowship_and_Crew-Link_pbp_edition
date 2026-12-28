import type { ReactNode } from "react";
import { Alert, Box, Button, Chip, Stack, Typography } from "@mui/material";
import type { AssistantProposalDocument } from "api-calls/assistant/assistantProposals";

/**
 * The shared shell of the text-item proposal cards (#408: locations,
 * lore and notes), reusing the outline revision pattern the NPC card
 * sets (ticket #407): a kind label and the proposal's saved state as
 * chips, the preview while the proposal can be read, the problem when
 * the server refused it, and Apply and Dismiss while it is pending. The
 * card itself writes nothing: Apply and Dismiss are the host's
 * callbacks.
 */
export function ProposalCardShell(props: {
  /** The kind's heading, e.g. "New location". */
  label: string;
  proposal: AssistantProposalDocument;
  /** Whether the payload passed the shared check and can be previewed. */
  readable: boolean;
  /** The lenient name read, shown when the proposal was refused. */
  refusedName: string | null;
  applying?: boolean;
  /** The refusal from the latest Apply attempt, shown while pending. */
  applyProblem?: string | null;
  onApply?: () => void;
  onDismiss?: () => void;
  /** The preview of the proposed item, rendered when it can be read. */
  children?: ReactNode;
  /**
   * The primary button's wording, for the cards whose pending action
   * is not an apply (#409's post draft sends to the composer). Defaults
   * to "Apply".
   */
  applyLabel?: string;
  /** The primary button's aria label; defaults to "Apply proposal". */
  applyAriaLabel?: string;
}) {
  const {
    label,
    proposal,
    readable,
    refusedName,
    applying = false,
    applyProblem,
    onApply,
    onDismiss,
    children,
    applyLabel = "Apply",
    applyAriaLabel = "Apply proposal",
  } = props;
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
          {label}
        </Typography>
        {proposal.state === "applied" && (
          <Chip
            size={"small"}
            label={
              proposal.appliedAutomatically
                ? "Applied automatically"
                : "Applied"
            }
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
      ) : readable ? (
        <Box sx={{ mt: 0.5 }}>{children}</Box>
      ) : (
        <Alert severity={"error"} sx={{ mt: 1 }}>
          {"This proposal cannot be read."}
        </Alert>
      )}
      {proposal.state === "pending" && applyProblem?.trim() && (
        <Alert severity={"error"} sx={{ mt: 1 }}>
          {applyProblem}
        </Alert>
      )}
      {proposal.state === "pending" && (onApply || onDismiss) && (
        <Stack direction={"row"} spacing={1} sx={{ mt: 1 }}>
          {onApply && readable && (
            <Button
              size={"small"}
              variant={"contained"}
              disabled={applying}
              onClick={onApply}
              aria-label={applyAriaLabel}
            >
              {applyLabel}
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

/** One labelled long-text field of a text-item preview (#408). */
export function ProposalTextField(props: {
  label: string;
  text: string | undefined;
}) {
  const { label, text } = props;
  if (text === undefined) {
    return null;
  }
  return (
    <Box sx={{ mt: 0.5 }}>
      <Typography variant={"caption"} color={"text.secondary"}>
        {label}
      </Typography>
      <Typography variant={"body2"} sx={{ whiteSpace: "pre-wrap" }}>
        {text}
      </Typography>
    </Box>
  );
}

/** One changed field's old and new values, as an edit preview lists them (#419). */
export interface ChangedFieldRow {
  label: string;
  current: string;
  next: string;
}

/**
 * The changed-fields preview of an edit (#419), the same pattern the
 * NPC edit card sets (#418): the item's name and each changed field
 * with its current value beside the proposed one. Fields the edit does
 * not name are not listed; a current value the server did not save (an
 * older proposal) reads as none.
 */
export function ProposalEditPreview(props: {
  name: string;
  rows: ChangedFieldRow[];
}) {
  const { name, rows } = props;
  return (
    <Box sx={{ mt: 0.5 }}>
      <Typography variant={"subtitle2"}>{name}</Typography>
      {rows.map((row) => (
        <Box key={row.label} sx={{ mt: 0.5 }}>
          <Typography variant={"caption"} color={"text.secondary"}>
            {row.label}
          </Typography>
          <Stack direction={"row"} spacing={1} alignItems={"baseline"}>
            <Typography
              variant={"body2"}
              sx={{ flex: 1, whiteSpace: "pre-wrap" }}
            >
              {row.current.trim() ? row.current : "—"}
            </Typography>
            <Typography variant={"body2"} color={"text.secondary"}>
              {"→"}
            </Typography>
            <Typography
              variant={"body2"}
              sx={{ flex: 1, whiteSpace: "pre-wrap" }}
            >
              {row.next}
            </Typography>
          </Stack>
        </Box>
      ))}
    </Box>
  );
}
