import { useState, type ChangeEvent } from "react";
import {
  Alert,
  Button,
  FormControlLabel,
  Stack,
  Switch,
  TextField,
  Typography,
  capitalize,
} from "@mui/material";
import {
  PLAYSET_NPC_RANKS,
  checkPlaysetProposal,
  type PlaysetLocationProposal,
  type PlaysetLoreProposal,
  type PlaysetNPCProposal,
  type PlaysetRandomTableProposal,
  type PlaysetNPCRank,
  type PlaysetProposal,
} from "../../../../supabase/functions/shared/playsetProposals";
import { refusalText } from "pages/Rulesets/RulesetBuilderPage/useProposalActions";
import { savePlaysetItem } from "api-calls/playsets/savePlaysetItem";
import { FormFrame } from "components/shared/FormFrame";
import {
  PLAYSET_LOCATION_GM_LABELS,
  PLAYSET_NPC_GM_LABELS,
} from "./playsetProposalFieldLabels";

export interface PlaysetProposalEditFormProps {
  /** The checked proposal being edited, in its current saved form. */
  proposal: PlaysetProposal;
  /**
   * Saves the edited, checked proposal. A refusal rejects, so the
   * form stays open showing why; the host saves nothing then.
   */
  onSave: (edited: PlaysetProposal) => void | Promise<void>;
  onCancel: () => void;
  /**
   * Hand mode (#743, #744, #745): the same form, used on the
   * adventure page for an NPC, a place, a lore entry or a random
   * table made or edited by hand. It opens inside the shared form
   * frame, shows the reveal switch last (#827: "Revealed when a
   * campaign starts" off for a new NPC, place or lore entry, "GM
   * only" on for a new random table), and
   * saves through the adventure item save call under `itemId` --
   * the existing item's id for an edit, or an id the form picks
   * when it opens for a new item, so saving again after a failed
   * or lost save updates that one item instead of adding a
   * second. A place's map background image shows only in builder
   * mode: by hand it is not the form's to touch, so a stored
   * place's map background, map and parent place stay as they
   * are. `onSaved` runs once the save lands, for the host to
   * close the form and reload its list; `onSave` is not called.
   */
  handMode?: {
    playsetId: string;
    itemId?: string;
    sharedWithPlayers?: boolean;
    title: string;
    onSaved?: () => void;
  };
}

/** A text field's value as an optional proposal field: blank means absent. */
function textOrUndefined(value: string): string | undefined {
  return value.trim().length > 0 ? value : undefined;
}

/** The GM details fields a proposal kind carries; none for the other kinds. */
function gmLabelsOf(kind: PlaysetProposal["kind"]): Array<[string, string]> {
  return kind === "npc"
    ? PLAYSET_NPC_GM_LABELS
    : kind === "location"
      ? PLAYSET_LOCATION_GM_LABELS
      : [];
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
  const { proposal, onSave, onCancel, handMode } = props;
  // The hand save's id (#743, #744), picked once when the form
  // opens: the given id for an edit, a fresh uuid for a new item,
  // held in state so every retry of this form's Save writes under
  // the same id.
  const [handItemId] = useState(
    () => handMode?.itemId ?? crypto.randomUUID()
  );
  const [sharedWithPlayers, setSharedWithPlayers] = useState(
    handMode?.sharedWithPlayers ?? false
  );
  // What each kind carries, read once here so the rest of the form
  // asks these and never switches on the kind itself: `named` and
  // `noted` are the proposal when it has a name or notes,
  // `gmDetails` and `gmLabels` its GM details and their fields.
  const named =
    proposal.kind === "plot-step" ||
    proposal.kind === "scene" ||
    proposal.kind === "introduction"
      ? undefined
      : proposal;
  const noted =
    proposal.kind === "npc" ||
    proposal.kind === "location" ||
    proposal.kind === "lore"
      ? proposal
      : undefined;
  const gmDetails =
    proposal.kind === "npc" || proposal.kind === "location"
      ? proposal.gmDetails
      : undefined;
  const gmLabels = gmLabelsOf(proposal.kind);
  const [name, setName] = useState(named?.name ?? "");
  const [voice, setVoice] = useState(
    proposal.kind === "npc" ? (proposal.voice ?? "") : ""
  );
  const [rank, setRank] = useState<string>(
    proposal.kind === "npc" ? (proposal.rank ?? "") : ""
  );
  const [gmValues, setGmValues] = useState<Record<string, string>>(() => {
    const values: Record<string, string> = {};
    for (const [field] of gmLabels) {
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
  const [notesPublic, setNotesPublic] = useState(noted?.notes?.public ?? "");
  const [notesGmOnly, setNotesGmOnly] = useState(noted?.notes?.gmOnly ?? "");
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
    proposal.kind === "plot-step" || proposal.kind === "scene"
      ? proposal.title
      : ""
  );
  const [summary, setSummary] = useState(
    proposal.kind === "plot-step"
      ? (proposal.summary ?? "")
      : proposal.kind === "scene"
        ? (proposal.intent ?? "")
        : ""
  );
  const [details, setDetails] = useState(
    proposal.kind === "plot-step"
      ? (proposal.details ?? "")
      : proposal.kind === "scene"
        ? (proposal.notes ?? "")
        : ""
  );
  const [opening, setOpening] = useState(
    proposal.kind === "scene" ? (proposal.opening ?? "") : ""
  );
  const [stakes, setStakes] = useState(
    proposal.kind === "scene" ? (proposal.stakes ?? "") : ""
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
    if (proposal.kind === "scene") {
      const candidate: Record<string, unknown> = {
        kind: proposal.kind,
        title,
      };
      const openingValue = textOrUndefined(opening);
      if (openingValue !== undefined) candidate.opening = openingValue;
      const stakesValue = textOrUndefined(stakes);
      if (stakesValue !== undefined) candidate.stakes = stakesValue;
      const intentValue = textOrUndefined(summary);
      if (intentValue !== undefined) candidate.intent = intentValue;
      const notesValue = textOrUndefined(details);
      if (notesValue !== undefined) candidate.notes = notesValue;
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
      if (rank.length > 0) candidate.rank = rank as PlaysetNPCRank;
    }
    if (proposal.kind === "location") {
      const imageValue = textOrUndefined(mapBackgroundImageFilename);
      if (imageValue !== undefined) {
        candidate.mapBackgroundImageFilename = imageValue;
      }
    }
    if (gmLabels.length > 0) {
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
      if (
        handMode &&
        (checked.proposal.kind === "npc" ||
          checked.proposal.kind === "location" ||
          checked.proposal.kind === "lore" ||
          checked.proposal.kind === "random-table")
      ) {
        // The hand save (#743, #744, #745, #771): the checked proposal,
        // the id this form picked when it opened and the switch's
        // sharing, through the one adventure item save call. Its
        // Markdown notes convert to stored content at that call's
        // edge, as the builder's apply converts them, and the
        // database writes item, GM details and both notes in one
        // transaction -- so a failed save writes nothing, and a
        // retry under the same id updates instead of copying.
        const handProposal:
          | PlaysetNPCProposal
          | PlaysetLocationProposal
          | PlaysetLoreProposal
          | PlaysetRandomTableProposal = checked.proposal;
        await savePlaysetItem({
          playsetId: handMode.playsetId,
          item: {
            ...handProposal,
            id: handItemId,
            sharedWithPlayers,
          },
        });
        handMode.onSaved?.();
      } else {
        await onSave(checked.proposal);
      }
    } catch (error) {
      setProblem(refusalText(error));
    } finally {
      setSaving(false);
    }
  };

  const fields = (
    <>
      {named && (
        <TextField
          label={"Name"}
          value={name}
          size={"small"}
          fullWidth
          onChange={(event) => setName(event.currentTarget.value)}
        />
      )}
      {proposal.kind === "npc" && (
        <TextField
          select
          label={"Rank"}
          value={rank}
          size={"small"}
          fullWidth
          onChange={(event) => setRank(event.currentTarget.value)}
          SelectProps={{ native: true }}
          sx={
            handMode
              ? { "& .MuiOutlinedInput-root": { minHeight: 44 } }
              : undefined
          }
        >
          <option value={""}>None</option>
          {PLAYSET_NPC_RANKS.map((oneRank) => (
            <option key={oneRank} value={oneRank}>
              {capitalize(oneRank)}
            </option>
          ))}
        </TextField>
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
            <Stack
              key={index}
              direction={
                handMode ? { xs: "column", sm: "row" } : "row"
              }
              spacing={1}
            >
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
                sx={handMode ? { minHeight: 44, minWidth: 44 } : undefined}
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
            sx={handMode ? { minHeight: 44 } : undefined}
          >
            Add row
          </Button>
        </>
      )}
      {(proposal.kind === "plot-step" || proposal.kind === "scene") && (
        <>
          <TextField
            label={"Title"}
            value={title}
            size={"small"}
            fullWidth
            onChange={(event) => setTitle(event.currentTarget.value)}
          />
          {proposal.kind === "scene" && (
            <>
              <TextField
                label={"Opening"}
                value={opening}
                size={"small"}
                fullWidth
                multiline
                minRows={2}
                onChange={(event) => setOpening(event.currentTarget.value)}
              />
              <TextField
                label={"Stakes"}
                value={stakes}
                size={"small"}
                fullWidth
                multiline
                minRows={2}
                onChange={(event) => setStakes(event.currentTarget.value)}
              />
            </>
          )}
          <TextField
            label={proposal.kind === "scene" ? "Intent" : "Summary"}
            value={summary}
            size={"small"}
            fullWidth
            multiline
            minRows={2}
            onChange={(event) => setSummary(event.currentTarget.value)}
          />
          <TextField
            label={proposal.kind === "scene" ? "Notes" : "Details"}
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
      {proposal.kind === "location" && !handMode && (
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
      {noted && (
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
      {handMode && (
        <Stack spacing={0.5}>
          <FormControlLabel
            control={
              <Switch
                checked={
                  proposal.kind === "random-table"
                    ? !sharedWithPlayers
                    : sharedWithPlayers
                }
                onChange={(event) =>
                  setSharedWithPlayers(
                    proposal.kind === "random-table"
                      ? !event.currentTarget.checked
                      : event.currentTarget.checked
                  )
                }
              />
            }
            label={
              proposal.kind === "random-table"
                ? "GM only"
                : "Revealed when a campaign starts"
            }
          />
          <Typography variant={"body2"} color={"text.secondary"}>
            {proposal.kind === "random-table"
              ? "Players never see a GM-only table, and rolls on it show only to GMs."
              : "Leave it off to reveal it during play."}
          </Typography>
        </Stack>
      )}
      {problem && !handMode && (
        <Alert severity={"error"}>{problem}</Alert>
      )}
    </>
  );

  if (handMode) {
    return (
      <FormFrame
        title={handMode.title}
        open
        onSave={() => void save()}
        onCancel={onCancel}
        busy={saving}
        error={problem ?? undefined}
      >
        <Stack
          spacing={2.5}
          sx={{
            // Static labels in hand mode (#743): a floated MUI label
            // is absolutely positioned, so one straddling the bottom
            // of the frame's scroll area paints over the footer bar
            // instead of clipping with the scroll box. In-flow
            // labels reserve their space above each field and
            // scroll away with the content.
            "& .MuiInputLabel-root": {
              position: "static",
              transform: "none",
            },
          }}
        >
          {fields}
        </Stack>
      </FormFrame>
    );
  }

  return (
    <Stack spacing={1} sx={{ mt: 1 }}>
      {fields}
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
