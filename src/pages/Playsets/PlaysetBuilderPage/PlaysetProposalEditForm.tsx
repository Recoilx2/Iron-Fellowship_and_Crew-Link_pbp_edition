import { useState, type ChangeEvent } from "react";
import { Alert, Button, Stack, TextField } from "@mui/material";
import {
  checkPlaysetProposal,
  type PlaysetIntroductionProposal,
  type PlaysetLocationProposal,
  type PlaysetLoreProposal,
  type PlaysetNPCProposal,
  type PlaysetPlotStepProposal,
  type PlaysetRandomTableProposal,
} from "../../../../supabase/functions/shared/playsetProposals";
import {
  PLAYSET_LOCATION_GM_LABELS,
  PLAYSET_NPC_GM_LABELS,
} from "./playsetProposalFieldLabels";

/**
 * The playset proposals the GM may edit before applying (#381,
 * #489): an NPC, a location, a lore entry, a random table, a plot
 * step or an introduction.
 */
export type EditablePlaysetProposal =
  | PlaysetNPCProposal
  | PlaysetLocationProposal
  | PlaysetLoreProposal
  | PlaysetRandomTableProposal
  | PlaysetPlotStepProposal
  | PlaysetIntroductionProposal;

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
 * The edit form for one pending playset proposal (#381, #489): the
 * fields of its kind -- its name, an NPC's voice, GM details and
 * Markdown notes, a location's GM details (its `fields` entries
 * included) and notes, a lore entry's notes, a random table's die
 * size and its rows' low, high and result, a plot step's title,
 * summary and GM-only details, or an introduction's Markdown text.
 * Saving builds the edited proposal, validates it with the shared
 * proposal shape check (#378) -- the check that also runs the
 * shared random table range check (#366, #489), so a table with a
 * gap or overlap is refused here naming the range problem, as a
 * missing name, title or introduction text is -- and nothing is
 * saved for a refused edit. Only a sound edit reaches the host's
 * save call (#381), which is what Apply later sends to the apply
 * function. Clearing an optional field saves it as absent.
 */
export function PlaysetProposalEditForm(props: PlaysetProposalEditFormProps) {
  const { proposal, onSave, onCancel } = props;
  const [name, setName] = useState(
    proposal.kind === "npc" ||
      proposal.kind === "location" ||
      proposal.kind === "lore" ||
      proposal.kind === "random-table"
      ? proposal.name
      : ""
  );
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
      ...(proposal.kind === "npc" ? PLAYSET_NPC_GM_LABELS : []),
      ...(proposal.kind === "location" ? PLAYSET_LOCATION_GM_LABELS : []),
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
    proposal.kind === "npc" ||
      proposal.kind === "location" ||
      proposal.kind === "lore"
      ? (proposal.notes?.public ?? "")
      : ""
  );
  const [notesGmOnly, setNotesGmOnly] = useState(
    proposal.kind === "npc" ||
      proposal.kind === "location" ||
      proposal.kind === "lore"
      ? (proposal.notes?.gmOnly ?? "")
      : ""
  );
  const [dieSizeText, setDieSizeText] = useState(
    proposal.kind === "random-table"
      ? proposal.dieSize != null
        ? String(proposal.dieSize)
        : ""
      : ""
  );
  const [tableRows, setTableRows] = useState<
    Array<{ low: string; high: string; result: string }>
  >(() =>
    proposal.kind === "random-table"
      ? proposal.rows.map((row) => ({
          low: String(row.low),
          high: String(row.high),
          result: row.result,
        }))
      : []
  );
  const [title, setTitle] = useState(
    proposal.kind === "plot-step" ? proposal.title : ""
  );
  const [summary, setSummary] = useState(
    proposal.kind === "plot-step" ? (proposal.summary ?? "") : ""
  );
  const [details, setDetails] = useState(
    proposal.kind === "plot-step" ? (proposal.details ?? "") : ""
  );
  const [introductionText, setIntroductionText] = useState(
    proposal.kind === "introduction" ? proposal.introduction : ""
  );
  const [mapBackgroundImageFilename, setMapBackgroundImageFilename] =
    useState(
      proposal.kind === "location"
        ? (proposal.mapBackgroundImageFilename ?? "")
        : ""
    );
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const gmLabels =
    proposal.kind === "npc"
      ? PLAYSET_NPC_GM_LABELS
      : proposal.kind === "location"
        ? PLAYSET_LOCATION_GM_LABELS
        : [];

  const editedProposal = (): Record<string, unknown> => {
    if (proposal.kind === "random-table") {
      const candidate: Record<string, unknown> = {
        kind: proposal.kind,
        name,
        rows: tableRows.map((row) => ({
          low: Number(row.low),
          high: Number(row.high),
          result: row.result,
        })),
      };
      const dieSizeValue = dieSizeText.trim();
      if (dieSizeValue.length > 0) {
        candidate.dieSize = Number(dieSizeValue);
      }
      return candidate;
    }
    if (proposal.kind === "plot-step") {
      const candidate: Record<string, unknown> = {
        kind: proposal.kind,
        title,
      };
      const summaryValue = textOrUndefined(summary);
      if (summaryValue !== undefined) candidate.summary = summaryValue;
      const detailsValue = textOrUndefined(details);
      if (detailsValue !== undefined) candidate.details = detailsValue;
      return candidate;
    }
    if (proposal.kind === "introduction") {
      return {
        kind: proposal.kind,
        introduction: introductionText,
      };
    }
    const candidate: Record<string, unknown> = {
      kind: proposal.kind,
      name,
    };
    if (proposal.kind === "npc") {
      const voiceValue = textOrUndefined(voice);
      if (voiceValue !== undefined) candidate.voice = voiceValue;
    }
    if (proposal.kind === "location") {
      const imageValue = textOrUndefined(mapBackgroundImageFilename);
      if (imageValue !== undefined) {
        candidate.mapBackgroundImageFilename = imageValue;
      }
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

  /**
   * One random table row field's change handler: the value is read
   * synchronously, before the state updater runs, so a deferred
   * update cannot outlive the event.
   */
  const rowFieldChange =
    (index: number, field: "low" | "high" | "result") =>
    (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const value = event.currentTarget.value;
      setTableRows((previous) =>
        previous.map((item, itemIndex) =>
          itemIndex === index ? { ...item, [field]: value } : item
        )
      );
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
      {(proposal.kind === "npc" ||
        proposal.kind === "location" ||
        proposal.kind === "lore" ||
        proposal.kind === "random-table") && (
        <TextField
          label={"Name"}
          value={name}
          size={"small"}
          fullWidth
          onChange={(event) => setName(event.currentTarget.value)}
        />
      )}
      {proposal.kind === "random-table" && (
        <>
          <TextField
            label={"Die size"}
            value={dieSizeText}
            size={"small"}
            fullWidth
            onChange={(event) => setDieSizeText(event.currentTarget.value)}
          />
          {tableRows.map((row, index) => (
            <Stack key={index} direction={"row"} spacing={1}>
              <TextField
                label={`Row ${index + 1} low`}
                value={row.low}
                size={"small"}
                onChange={rowFieldChange(index, "low")}
              />
              <TextField
                label={`Row ${index + 1} high`}
                value={row.high}
                size={"small"}
                onChange={rowFieldChange(index, "high")}
              />
              <TextField
                label={`Row ${index + 1} result`}
                value={row.result}
                size={"small"}
                fullWidth
                onChange={rowFieldChange(index, "result")}
              />
              <Button
                size={"small"}
                onClick={() =>
                  setTableRows((previous) =>
                    previous.filter((_, itemIndex) => itemIndex !== index)
                  )
                }
                aria-label={`Remove row ${index + 1}`}
              >
                Remove
              </Button>
            </Stack>
          ))}
          <Button
            size={"small"}
            onClick={() =>
              setTableRows((previous) => [
                ...previous,
                { low: "", high: "", result: "" },
              ])
            }
            aria-label={"Add random table row"}
          >
            Add row
          </Button>
        </>
      )}
      {proposal.kind === "plot-step" && (
        <>
          <TextField
            label={"Title"}
            value={title}
            size={"small"}
            fullWidth
            onChange={(event) => setTitle(event.currentTarget.value)}
          />
          <TextField
            label={"Summary"}
            value={summary}
            size={"small"}
            fullWidth
            multiline
            minRows={2}
            onChange={(event) => setSummary(event.currentTarget.value)}
          />
          <TextField
            label={"Details"}
            value={details}
            size={"small"}
            fullWidth
            multiline
            minRows={2}
            onChange={(event) => setDetails(event.currentTarget.value)}
          />
        </>
      )}
      {proposal.kind === "introduction" && (
        <TextField
          label={"Introduction"}
          value={introductionText}
          size={"small"}
          fullWidth
          multiline
          minRows={3}
          onChange={(event) => setIntroductionText(event.currentTarget.value)}
        />
      )}
      {proposal.kind === "location" && (
        <TextField
          label={"Map background image"}
          value={mapBackgroundImageFilename}
          size={"small"}
          fullWidth
          onChange={(event) =>
            setMapBackgroundImageFilename(event.currentTarget.value)
          }
        />
      )}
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
          onChange={(event) => {
            const value = event.currentTarget.value;
            setGmValues((previous) => ({ ...previous, [field]: value }));
          }}
        />
      ))}
      {fieldEntries.map((entry, index) => (
        <TextField
          key={entry.key}
          label={entry.key}
          value={entry.value}
          size={"small"}
          fullWidth
          onChange={(event) => {
            const value = event.currentTarget.value;
            setFieldEntries((previous) =>
              previous.map((item, itemIndex) =>
                itemIndex === index ? { ...item, value } : item
              )
            );
          }}
        />
      ))}
      {(proposal.kind === "npc" ||
        proposal.kind === "location" ||
        proposal.kind === "lore") && (
        <>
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
        </>
      )}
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
