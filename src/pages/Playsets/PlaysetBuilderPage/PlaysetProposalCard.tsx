import { Alert, Box, Button, Chip, Stack, Typography } from "@mui/material";
import type { ReactNode } from "react";
import type { BuilderProposalState } from "api-calls/builder/_builder.type";
import {
  checkPlaysetProposal,
  type PlaysetProposal,
} from "../../../../supabase/functions/shared/playsetProposals";

/**
 * The preview card for one playset builder proposal (#379): given the
 * proposed NPC, location or lore entry, it renders a readable preview
 * -- its name, its voice (an NPC's) or GM details where it carries
 * them, and its Markdown notes as text -- with Apply and Dismiss
 * while the proposal is pending. The card itself writes nothing:
 * Apply and Dismiss are the host's callbacks, wired by
 * `usePlaysetProposalActions` to the creator-only apply function
 * (#379's `apply_playset_proposal`) and the saved proposal state.
 *
 * A server-marked invalid proposal, and one whose saved shape the
 * shared check (#378) cannot read, render as error cards naming the
 * problem with no Apply (a pending unreadable one can still be
 * dismissed). A refusal from the host's latest attempt shows on a
 * pending card while it stays pending, as the ruleset card does
 * (#329, #321).
 */
export interface PlaysetProposalCardState {
  status: BuilderProposalState;
  /**
   * For an invalid proposal: the problem the server's check named.
   * For a pending one: the host's refusal from its latest Apply (or
   * Dismiss) attempt -- the database refusing, say -- shown on the
   * card while the proposal stays pending.
   */
  problem?: string;
}

export interface PlaysetProposalCardProps {
  /**
   * The proposed item. A pending proposal's saved item is a checked
   * `PlaysetProposal`; an invalid one's is whatever the model's tool
   * call carried, so this stays `unknown` and the card refuses what
   * it cannot read rather than throwing.
   */
  proposal: unknown;
  state: PlaysetProposalCardState;
  onApply?: () => void;
  onDismiss?: () => void;
}

const KIND_LABELS: Record<PlaysetProposal["kind"], string> = {
  npc: "NPC",
  location: "Location",
  lore: "Lore",
};

/** The GM details field labels for one kind, in reading order. */
const NPC_GM_LABELS: Array<[string, string]> = [
  ["goal", "Goal"],
  ["role", "Role"],
  ["descriptor", "Descriptor"],
  ["disposition", "Disposition"],
  ["activity", "Activity"],
  ["firstLook", "First look"],
  ["revealedAspect", "Revealed aspect"],
];

const LOCATION_GM_LABELS: Array<[string, string]> = [
  ["descriptor", "Descriptor"],
  ["trouble", "Trouble"],
  ["locationFeatures", "Location features"],
];

function Field(props: { label: string; children: ReactNode }) {
  return (
    <Box>
      <Typography variant={"caption"} color={"text.secondary"}>
        {props.label}
      </Typography>
      <Typography variant={"body2"} sx={{ whiteSpace: "pre-wrap" }}>
        {props.children}
      </Typography>
    </Box>
  );
}

/** The text fields one GM details object carries, in reading order. */
function gmFields(
  gmDetails: Record<string, unknown> | undefined,
  labels: Array<[string, string]>
): Array<{ label: string; value: string }> {
  if (!gmDetails) return [];
  const shown: Array<{ label: string; value: string }> = [];
  for (const [field, label] of labels) {
    const value = gmDetails[field];
    if (typeof value === "string" && value.trim().length > 0) {
      shown.push({ label, value });
    }
  }
  return shown;
}

/** One proposal's readable preview: name, voice or GM details, notes. */
function ProposalPreview(props: { proposal: PlaysetProposal }) {
  const { proposal } = props;
  const gmDetails = (
    proposal.kind === "npc" || proposal.kind === "location"
      ? proposal.gmDetails
      : undefined
  ) as Record<string, unknown> | undefined;
  const fields =
    proposal.kind === "npc"
      ? gmFields(gmDetails, NPC_GM_LABELS)
      : proposal.kind === "location"
        ? gmFields(gmDetails, LOCATION_GM_LABELS)
        : [];
  const locationFields =
    proposal.kind === "location"
      ? Object.entries(gmDetails?.fields ?? {}).filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === "string" && entry[1].trim().length > 0
        )
      : [];
  const notes = proposal.notes;
  return (
    <Stack spacing={0.75} sx={{ mt: 0.5 }}>
      <Typography variant={"subtitle1"}>{proposal.name}</Typography>
      {proposal.kind === "npc" && proposal.voice?.trim() && (
        <Field label={"Voice"}>{proposal.voice}</Field>
      )}
      {fields.map((field) => (
        <Field key={field.label} label={field.label}>
          {field.value}
        </Field>
      ))}
      {locationFields.map(([label, value]) => (
        <Field key={label} label={label}>
          {value}
        </Field>
      ))}
      {notes?.public?.trim() && (
        <Field label={"Public note"}>{notes.public}</Field>
      )}
      {notes?.gmOnly?.trim() && (
        <Field label={"GM-only note"}>{notes.gmOnly}</Field>
      )}
    </Stack>
  );
}

export function PlaysetProposalCard(props: PlaysetProposalCardProps) {
  const { proposal, state, onApply, onDismiss } = props;
  const checked = checkPlaysetProposal(proposal);
  const eyebrow =
    "proposal" in checked
      ? `New ${KIND_LABELS[checked.proposal.kind]}`
      : "Builder proposal";

  const shell = (children: ReactNode) => (
    <Box
      component={"section"}
      sx={{ border: 1, borderColor: "divider", borderRadius: 1, p: 1, mt: 1 }}
      aria-label={"Builder proposal"}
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
          {eyebrow}
        </Typography>
        {state.status === "applied" && (
          <Chip size={"small"} label={"Applied"} />
        )}
        {state.status === "dismissed" && (
          <Chip size={"small"} label={"Dismissed"} />
        )}
      </Stack>
      {children}
    </Box>
  );

  // A server-marked invalid proposal is never applied: its problem
  // is already named, and there is nothing to preview or apply.
  if (state.status === "invalid") {
    return shell(
      <Alert severity={"error"} sx={{ mt: 1 }}>
        {state.problem?.trim()
          ? state.problem
          : "The builder's check refused this proposal."}
      </Alert>
    );
  }

  // A proposal whose saved shape the shared check cannot read cannot
  // be applied; a pending one can still be dismissed.
  if (!("proposal" in checked)) {
    return shell(
      <>
        <Alert severity={"error"} sx={{ mt: 1 }}>
          {checked.problem}
        </Alert>
        {state.status === "pending" && onDismiss && (
          <Stack direction={"row"} spacing={1} sx={{ mt: 1 }}>
            <Button
              size={"small"}
              onClick={onDismiss}
              aria-label={"Dismiss proposal"}
            >
              Dismiss
            </Button>
          </Stack>
        )}
      </>
    );
  }

  const pending = state.status === "pending";
  return shell(
    <>
      <ProposalPreview proposal={checked.proposal} />
      {pending && state.problem?.trim() && (
        <Alert severity={"error"} sx={{ mt: 1 }}>
          {state.problem}
        </Alert>
      )}
      {pending && (onApply || onDismiss) && (
        <Stack direction={"row"} spacing={1} sx={{ mt: 1 }}>
          {onApply && (
            <Button
              size={"small"}
              variant={"contained"}
              onClick={onApply}
              aria-label={"Apply proposal"}
            >
              Apply
            </Button>
          )}
          {onDismiss && (
            <Button
              size={"small"}
              onClick={onDismiss}
              aria-label={"Dismiss proposal"}
            >
              Dismiss
            </Button>
          )}
        </Stack>
      )}
    </>
  );
}
