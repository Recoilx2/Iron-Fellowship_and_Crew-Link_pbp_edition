import { useState } from "react";
import { Alert, Button, Stack, TextField } from "@mui/material";
import {
  checkPlaysetProposal,
  type PlaysetLocationProposal,
  type PlaysetLoreProposal,
  type PlaysetNPCProposal,
} from "../../../../supabase/functions/shared/playsetProposals";

/**
 * The playset proposals the GM may edit before applying (#381): an
 * NPC, a location or a lore entry. Random tables, plot steps and
 * introductions gain their forms here in #489.
 */
export type EditablePlaysetProposal =
  | PlaysetNPCProposal
  | PlaysetLocationProposal
  | PlaysetLoreProposal;

export interface PlaysetProposalEditFormProps {
  /** The checked proposal being edited, in its current saved form. */
  proposal: EditablePlaysetProposal;
  /**
   * Saves the edited, checked proposal. A refusal rejects, so the
   * form stays open showing why; the host saves nothing then.
   */
  onSave: (edited: EditablePlaysetProposal) => void | Promise<void>;
  onCancel: () => void;
}

/** The GM details field labels for one kind, in form order. */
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

/** A text field's value as an optional proposal field: blank means absent. */
function textOrUndefined(value: string): string | undefined {
  return value.trim().length > 0 ? value : undefined;
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message;
  }
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === "string" && message.trim().length > 0
    ? message
    : "The edited proposal couldn't be saved.";
}

/**
 * The edit form for one pending playset proposal (#381): the fields
 * of its kind -- its name, an NPC's voice, GM details and Markdown
 * notes, a location's GM details (its `fields` entries included) and
 * notes, or a lore entry's notes. Saving builds the edited proposal,
 * validates it with the shared proposal shape check (#378) -- a
 * missing name is refused here, naming the problem, and nothing is
 * saved -- and only a sound edit reaches the host's save call (#381),
 * which is what Apply later sends to the apply function. Clearing an
 * optional field saves it as absent.
 */
export function PlaysetProposalEditForm(props: PlaysetProposalEditFormProps) {
  const { proposal, onSave, onCancel } = props;
  const [name, setName] = useState(proposal.name);
  const [voice, setVoice] = useState(
    proposal.kind === "npc" ? (proposal.voice ?? "") : ""
  );
  const [gmValues, setGmValues] = useState<Record<string, string>>(() => {
    const gmDetails =
      proposal.kind === "npc" || proposal.kind === "location"
        ? proposal.gmDetails
        : undefined;
    const values: Record<string, string> = {};
    for (const [field] of [
      ...(proposal.kind === "npc" ? NPC_GM_LABELS : []),
      ...(proposal.kind === "location" ? LOCATION_GM_LABELS : []),
    ]) {
      const value = (gmDetails as Record<string, string> | undefined)?.[field];
      values[field] = value ?? "";
    }
    return values;
  });
  const [fieldEntries, setFieldEntries] = useState<
    Array<{ key: string; value: string }>
  >(() =>
    proposal.kind === "location"
      ? Object.entries(proposal.gmDetails?.fields ?? {}).map(([key, value]) => ({
          key,
          value,
        }))
      : []
  );
  const [notesPublic, setNotesPublic] = useState(
    proposal.notes?.public ?? ""
  );
  const [notesGmOnly, setNotesGmOnly] = useState(
    proposal.notes?.gmOnly ?? ""
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const gmLabels =
    proposal.kind === "npc"
      ? NPC_GM_LABELS
      : proposal.kind === "location"
        ? LOCATION_GM_LABELS
        : [];

  const editedProposal = (): Record<string, unknown> => {
    const candidate: Record<string, unknown> = {
      kind: proposal.kind,
      name,
    };
    if (proposal.kind === "npc") {
      const voiceValue = textOrUndefined(voice);
      if (voiceValue !== undefined) candidate.voice = voiceValue;
    }
    if (proposal.kind === "npc" || proposal.kind === "location") {
      const gmDetails: Record<string, unknown> = {};
      for (const [field] of gmLabels) {
        const value = textOrUndefined(gmValues[field] ?? "");
        if (value !== undefined) gmDetails[field] = value;
      }
      if (proposal.kind === "location") {
        const fields: Record<string, string> = {};
        for (const entry of fieldEntries) {
          if (entry.value.trim().length > 0) fields[entry.key] = entry.value;
        }
        if (Object.keys(fields).length > 0) gmDetails.fields = fields;
      }
      if (Object.keys(gmDetails).length > 0) candidate.gmDetails = gmDetails;
    }
    const notes: Record<string, string> = {};
    const publicNote = textOrUndefined(notesPublic);
    if (publicNote !== undefined) notes.public = publicNote;
    const gmOnlyNote = textOrUndefined(notesGmOnly);
    if (gmOnlyNote !== undefined) notes.gmOnly = gmOnlyNote;
    if (Object.keys(notes).length > 0) candidate.notes = notes;
    return candidate;
  };

  const save = async (): Promise<void> => {
    setProblem(null);
    const checked = checkPlaysetProposal(editedProposal());
    if (!("proposal" in checked)) {
      setProblem(checked.problem);
      return;
    }
    setSaving(true);
    try {
      await onSave(checked.proposal as EditablePlaysetProposal);
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Stack spacing={1} sx={{ mt: 1 }}>
      <TextField
        label={"Name"}
        value={name}
        size={"small"}
        fullWidth
        onChange={(event) => setName(event.currentTarget.value)}
      />
      {proposal.kind === "npc" && (
        <TextField
          label={"Voice"}
          value={voice}
          size={"small"}
          fullWidth
          onChange={(event) => setVoice(event.currentTarget.value)}
        />
      )}
      {gmLabels.map(([field, label]) => (
        <TextField
          key={field}
          label={label}
          value={gmValues[field] ?? ""}
          size={"small"}
          fullWidth
          multiline
          minRows={1}
          onChange={(event) =>
            setGmValues((previous) => ({
              ...previous,
              [field]: event.currentTarget.value,
            }))
          }
        />
      ))}
      {fieldEntries.map((entry, index) => (
        <TextField
          key={entry.key}
          label={entry.key}
          value={entry.value}
          size={"small"}
          fullWidth
          onChange={(event) =>
            setFieldEntries((previous) =>
              previous.map((item, itemIndex) =>
                itemIndex === index
                  ? { ...item, value: event.currentTarget.value }
                  : item
              )
            )
          }
        />
      ))}
      <TextField
        label={"Public note"}
        value={notesPublic}
        size={"small"}
        fullWidth
        multiline
        minRows={2}
        onChange={(event) => setNotesPublic(event.currentTarget.value)}
      />
      <TextField
        label={"GM-only note"}
        value={notesGmOnly}
        size={"small"}
        fullWidth
        multiline
        minRows={2}
        onChange={(event) => setNotesGmOnly(event.currentTarget.value)}
      />
      {problem && (
        <Alert severity={"error"}>{problem}</Alert>
      )}
      <Stack direction={"row"} spacing={1}>
        <Button
          size={"small"}
          variant={"contained"}
          disabled={saving}
          onClick={() => void save()}
          aria-label={"Save edited proposal"}
        >
          Save edit
        </Button>
        <Button
          size={"small"}
          disabled={saving}
          onClick={onCancel}
          aria-label={"Cancel editing proposal"}
        >
          Cancel
        </Button>
      </Stack>
    </Stack>
  );
}
