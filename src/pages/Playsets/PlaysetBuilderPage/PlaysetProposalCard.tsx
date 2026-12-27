import { useEffect, useState, type ReactNode } from "react";
import { Alert, Button, Stack, Typography } from "@mui/material";
import {
  ProposalCardField,
  ProposalCardShell,
  type ProposalCardState,
} from "pages/Rulesets/RulesetBuilderPage/ProposalCardShell";
import {
  checkPlaysetProposal,
  formatRangeText,
  type PlaysetProposal,
} from "../../../../supabase/functions/shared/playsetProposals";
import { PLAYSET_PROPOSAL_KIND_LABELS } from "./playsetProposalKindLabels";
import {
  PLAYSET_LOCATION_GM_LABELS,
  PLAYSET_NPC_GM_LABELS,
} from "./playsetProposalFieldLabels";
import {
  PlaysetProposalEditForm,
  type EditablePlaysetProposal,
} from "./PlaysetProposalEditForm";
import {
  getBuilderDocumentImageUrl,
  isBuilderImageFilename,
  listPlaysetBuilderDocuments,
  playsetBuilderDocumentPath,
} from "api-calls/rulesets/builderDocuments";
import { PlaysetProposalMapPreview } from "./PlaysetProposalMapPreview";

/**
 * The preview card for one playset builder proposal (#379): given the
 * proposed item, it renders a readable preview
 * -- its name, its voice (an NPC's) or GM details where it carries
 * them, and its Markdown notes as text -- with Apply and Dismiss
 * while the proposal is pending. A random table, plot step or
 * introduction proposal (#393) previews its name and rows, its title
 * with summary and details, or its text; applying those three kinds
 * goes through the same apply function (#380). A pending proposal
 * of any kind also offers Edit (#381, #489): its form replaces the
 * preview until the edited version is saved through the host's
 * callback, and Apply then sends that edited version. The
 * card itself writes nothing:
 * Apply, Dismiss and Edit are the host's callbacks, wired by
 * `usePlaysetProposalActions` to the creator-only apply function
 * (#379's `apply_playset_proposal`), the saved edited version and
 * the saved proposal state.
 *
 * A server-marked invalid proposal, and one whose saved shape the
 * shared check (#378) cannot read, render as error cards naming the
 * problem with no Apply (a pending unreadable one can still be
 * dismissed). A refusal from the host's latest attempt shows on a
 * pending card while it stays pending, as the ruleset card does
 * (#329, #321).
 */
export interface PlaysetProposalCardProps {
  /**
   * The proposed item. A pending proposal's saved item is a checked
   * `PlaysetProposal`; an invalid one's is whatever the model's tool
   * call carried, so this stays `unknown` and the card refuses what
   * it cannot read rather than throwing.
   */
  proposal: unknown;
  state: ProposalCardState;
  onApply?: () => void;
  onDismiss?: () => void;
  /**
   * Saves this proposal's edited version (#381, #489). Offered only
   * on a pending proposal; a refusal rejects, so the form stays
   * open showing why.
   */
  onEdit?: (edited: EditablePlaysetProposal) => void | Promise<void>;
  /**
   * The creator and playset whose builder folder a location
   * proposal's named map image (#383) is checked against: the
   * card lists that folder's uploads and previews the image when
   * it is still there. Without them the image goes unchecked.
   */
  uid?: string;
  playsetId?: string;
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

/**
 * One proposal's readable preview: name (a plot step's title, an
 * introduction's text), voice or GM details, and notes where the
 * kind carries them; a random table also shows its die and rows.
 */
function ProposalPreview(props: {
  proposal: PlaysetProposal;
  mapPreview?: ReactNode;
}) {
  const { proposal, mapPreview } = props;
  const gmDetails = (
    proposal.kind === "npc" || proposal.kind === "location"
      ? proposal.gmDetails
      : undefined
  ) as Record<string, unknown> | undefined;
  const fields =
    proposal.kind === "npc"
      ? gmFields(gmDetails, PLAYSET_NPC_GM_LABELS)
      : proposal.kind === "location"
        ? gmFields(gmDetails, PLAYSET_LOCATION_GM_LABELS)
        : [];
  const locationFields =
    proposal.kind === "location"
      ? Object.entries(gmDetails?.fields ?? {}).filter(
          (entry): entry is [string, string] =>
            typeof entry[1] === "string" && entry[1].trim().length > 0
        )
      : [];
  const notes =
    proposal.kind === "npc" ||
    proposal.kind === "location" ||
    proposal.kind === "lore"
      ? proposal.notes
      : undefined;
  const title =
    proposal.kind === "plot-step"
      ? proposal.title
      : proposal.kind === "introduction"
        ? undefined
        : proposal.name;
  return (
    <Stack spacing={0.75} sx={{ mt: 0.5 }}>
      {title && <Typography variant={"subtitle1"}>{title}</Typography>}
      {mapPreview}
      {proposal.kind === "npc" && proposal.voice?.trim() && (
        <ProposalCardField label={"Voice"}>{proposal.voice}</ProposalCardField>
      )}
      {proposal.kind === "random-table" && (
        <>
          <ProposalCardField label={"Die"}>
            {`d${proposal.dieSize ?? 100}`}
          </ProposalCardField>
          <ProposalCardField label={"Rows"}>
            {proposal.rows
              .map((row) => `${formatRangeText(row.low, row.high)}: ${row.result}`)
              .join("\n")}
          </ProposalCardField>
        </>
      )}
      {proposal.kind === "plot-step" && proposal.summary?.trim() && (
        <ProposalCardField label={"Summary"}>
          {proposal.summary}
        </ProposalCardField>
      )}
      {proposal.kind === "plot-step" && proposal.details?.trim() && (
        <ProposalCardField label={"Details"}>
          {proposal.details}
        </ProposalCardField>
      )}
      {proposal.kind === "introduction" && (
        <ProposalCardField label={"Introduction"}>
          {proposal.introduction}
        </ProposalCardField>
      )}
      {fields.map((field) => (
        <ProposalCardField key={field.label} label={field.label}>
          {field.value}
        </ProposalCardField>
      ))}
      {locationFields.map(([label, value]) => (
        <ProposalCardField key={label} label={label}>
          {value}
        </ProposalCardField>
      ))}
      {notes?.public?.trim() && (
        <ProposalCardField label={"Public note"}>{notes.public}</ProposalCardField>
      )}
      {notes?.gmOnly?.trim() && (
        <ProposalCardField label={"GM-only note"}>{notes.gmOnly}</ProposalCardField>
      )}
    </Stack>
  );
}

export function PlaysetProposalCard(props: PlaysetProposalCardProps) {
  const { proposal, state, onApply, onDismiss, onEdit, uid, playsetId } =
    props;
  const [editing, setEditing] = useState(false);

  // The map image a pending location proposal names (#383): the
  // card checks the playset's builder folder for it, as decision
  // #483 leaves that check to the card (the server checks only the
  // proposal's shape). A missing image shows an error below with
  // no Apply; a present one previews under a hex grid. A check
  // that fails -- a network error, say -- shows a Retry instead of
  // "no longer available", and a named image with no result yet,
  // including when uid or playsetId is absent so no check can run,
  // counts as still being checked, with no Apply (#682).
  const rawRecord =
    proposal !== null && typeof proposal === "object" && !Array.isArray(proposal)
      ? (proposal as { kind?: unknown; mapBackgroundImageFilename?: unknown })
      : undefined;
  const rawImageName =
    rawRecord?.kind === "location" &&
    typeof rawRecord.mapBackgroundImageFilename === "string"
      ? rawRecord.mapBackgroundImageFilename.trim()
      : undefined;
  const namedImage = rawImageName && rawImageName.length > 0 ? rawImageName : undefined;
  const imageKey =
    namedImage && uid && playsetId
      ? `${playsetId}/${namedImage}`
      : undefined;
  const [imageCheck, setImageCheck] = useState<
    | { key: string; status: "found"; url: string }
    | { key: string; status: "missing" }
    | { key: string; status: "error" }
    | undefined
  >(undefined);
  // Retry re-runs the check: the attempt counter sits in the
  // effect's dependencies, so incrementing it lists the folder
  // again (#682).
  const [imageCheckAttempt, setImageCheckAttempt] = useState(0);
  useEffect(() => {
    if (!namedImage || !uid || !playsetId || !imageKey) {
      return;
    }
    if (state.status !== "pending") {
      return;
    }
    let cancelled = false;
    let objectUrl: string | undefined;
    listPlaysetBuilderDocuments(uid, playsetId)
      .then(async (documents) => {
        if (cancelled) return;
        const found = documents.some(
          (document) =>
            document.name === namedImage &&
            isBuilderImageFilename(document.name)
        );
        if (!found) {
          setImageCheck({ key: imageKey, status: "missing" });
          return;
        }
        const url = await getBuilderDocumentImageUrl(
          playsetBuilderDocumentPath(uid, playsetId, namedImage)
        );
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        objectUrl = url;
        setImageCheck({ key: imageKey, status: "found", url });
      })
      .catch(() => {
        if (!cancelled) {
          // A failed check is not a missing image: the card offers
          // Retry rather than "no longer available" (#682).
          setImageCheck({ key: imageKey, status: "error" });
        }
      });
    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [namedImage, uid, playsetId, imageKey, state.status, imageCheckAttempt]);

  const checked = checkPlaysetProposal(proposal);
  const eyebrow =
    "proposal" in checked
      ? `New ${PLAYSET_PROPOSAL_KIND_LABELS[checked.proposal.kind]}`
      : "Builder proposal";

  // A server-marked invalid proposal is never applied: its problem
  // is already named, and there is nothing to preview or apply.
  if (state.status === "invalid") {
    return (
      <ProposalCardShell eyebrow={eyebrow} state={state}>
        <Alert severity={"error"} sx={{ mt: 1 }}>
          {state.problem?.trim()
            ? state.problem
            : "The builder's check refused this proposal."}
        </Alert>
      </ProposalCardShell>
    );
  }

  // A proposal whose saved shape the shared check cannot read cannot
  // be applied; a pending one can still be dismissed.
  if (!("proposal" in checked)) {
    return (
      <ProposalCardShell eyebrow={eyebrow} state={state}>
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
      </ProposalCardShell>
    );
  }

  const pending = state.status === "pending";
  const editableProposal: EditablePlaysetProposal = checked.proposal;
  const canEdit = pending && Boolean(onEdit);
  if (canEdit && editing) {
    return (
      <ProposalCardShell eyebrow={eyebrow} state={state}>
        <PlaysetProposalEditForm
          proposal={editableProposal}
          onSave={async (edited) => {
            await onEdit?.(edited);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      </ProposalCardShell>
    );
  }
  const currentImageCheck =
    imageKey && imageCheck?.key === imageKey ? imageCheck : undefined;
  const imageMissing = currentImageCheck?.status === "missing";
  const imageError = currentImageCheck?.status === "error";
  const imageUrl =
    currentImageCheck?.status === "found" ? currentImageCheck.url : undefined;
  // A named image with no result yet -- including when uid or
  // playsetId is absent, so no check can run -- is still being
  // checked, and Apply waits for the result (#682).
  const imageChecking = Boolean(pending && namedImage && !currentImageCheck);
  const imageBlocksApply = imageMissing || imageError || imageChecking;

  // Retry clears the failed result and re-runs the listing+check;
  // when it finds the image, Apply comes back without a reload.
  const retryImageCheck = () => {
    setImageCheck(undefined);
    setImageCheckAttempt((attempt) => attempt + 1);
  };
  return (
    <ProposalCardShell eyebrow={eyebrow} state={state}>
      <>
        <ProposalPreview
          proposal={checked.proposal}
          mapPreview={
            imageUrl && playsetId && checked.proposal.kind === "location" ? (
              <PlaysetProposalMapPreview
                playsetId={playsetId}
                locationName={checked.proposal.name}
                imageUrl={imageUrl}
              />
            ) : undefined
          }
        />
        {pending && imageChecking && (
          <Alert severity={"info"} sx={{ mt: 1 }}>
            {`Still checking the uploaded image ${namedImage}.`}
          </Alert>
        )}
        {pending && imageError && (
          <Alert
            severity={"error"}
            sx={{ mt: 1 }}
            action={
              <Button
                size={"small"}
                onClick={retryImageCheck}
                aria-label={"Retry image check"}
              >
                Retry
              </Button>
            }
          >
            {`The check for the uploaded image ${namedImage} failed, so this location cannot be applied yet.`}
          </Alert>
        )}
        {pending && imageMissing && (
          <Alert severity={"error"} sx={{ mt: 1 }}>
            {`The uploaded image ${namedImage} is no longer available, so this location cannot be applied.`}
          </Alert>
        )}
        {pending && state.problem?.trim() && (
          <Alert severity={"error"} sx={{ mt: 1 }}>
            {state.problem}
          </Alert>
        )}
        {pending && (onApply || onDismiss || canEdit) && (
          <Stack direction={"row"} spacing={1} sx={{ mt: 1 }}>
            {onApply && !imageBlocksApply && (
              <Button
                size={"small"}
                variant={"contained"}
                onClick={onApply}
                aria-label={"Apply proposal"}
              >
                Apply
              </Button>
            )}
            {canEdit && (
              <Button
                size={"small"}
                onClick={() => setEditing(true)}
                aria-label={"Edit proposal"}
              >
                Edit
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
    </ProposalCardShell>
  );
}
