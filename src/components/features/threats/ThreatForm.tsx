import { useState } from "react";
import {
  FormControlLabel,
  Stack,
  Switch,
  TextField,
  Typography,
  capitalize,
} from "@mui/material";
import { FormFrame } from "components/shared/FormFrame";
import { shownReference } from "functions/errorReference";
import {
  MENACE_BOXES,
  filledBoxes,
  ticksForBoxes,
  type ThreatRank,
} from "../../../../supabase/functions/shared/menaceAmounts";

/**
 * The threat form (#840, spec #708, user stories 3 and 20): the one
 * form for a threat the creator builds by hand, shown on the adventure
 * page now and reused in a campaign's copy of the threat. It takes the
 * threat it edits (`threat`, absent for a new one) and a save adapter,
 * so the form itself knows nothing about adventures, campaigns or the
 * database: the host it is opened from supplies the adapter that
 * writes it.
 *
 * The fields are what a threat is: its name, its rank (troublesome to
 * epic, dangerous by default), what players see (Markdown), its goal,
 * what happens when the menace track fills (Markdown), its notes
 * (Markdown), the starting menace -- chosen in boxes of the app's
 * ten-box track, saved in ticks -- and the "Revealed when a campaign
 * starts" switch, off by default so a threat is revealed during play.
 *
 * Saving goes through the adapter under the id the form picks when it
 * opens (the threat's own id for an edit, a fresh uuid for a new
 * threat), held in state so a retry after a failed or lost save
 * updates that one threat instead of adding a second. A failed save
 * keeps every field on screen and says so in one generic line with the
 * code of the log line that carries the details: the database's own
 * wording never reaches the creator. `onSaved` runs once a save lands,
 * for the host to close the form and reload its list.
 */

/** The ranks a threat can have, in reading order. */
const THREAT_RANKS: ThreatRank[] = [
  "troublesome",
  "dangerous",
  "formidable",
  "extreme",
  "epic",
];

/** A threat as the form holds and saves it. */
export interface ThreatValues {
  /** The threat's id; absent for one being made. */
  id?: string;
  name: string;
  rank: string;
  /** What players see once the GM reveals it (Markdown). */
  description: string;
  /** What the threat is trying to do. */
  goal: string;
  /** What happens when the menace track fills (Markdown). */
  whenFull: string;
  /** The GM's own notes (Markdown). */
  notes: string;
  /** The menace track's ticks so far, 0 to 40. */
  menaceTicks: number;
  /** True when a campaign that starts shows the threat to its players. */
  sharedWithPlayers: boolean;
}

/**
 * How a host saves a threat: the adapter hands the form's draft, with
 * the id the form picked, to whatever writes that side's threats --
 * the adventure page's creator-only save now, a campaign's copy later.
 * A refusal rejects, so the form stays open showing the failure and
 * nothing is written.
 */
export interface ThreatSaveAdapter {
  save: (threat: ThreatValues & { id: string }) => Promise<void>;
}

export interface ThreatFormProps {
  /** The threat being edited, or absent for a new one. */
  threat?: ThreatValues;
  adapter: ThreatSaveAdapter;
  /** The frame's heading; the host names the threat it edits. */
  title?: string;
  /** Runs once a save lands, for the host to close the form and reload. */
  onSaved?: () => void;
  onCancel: () => void;
}

/** One generic line for a failed save, carrying the logged code (story 38). */
const SAVE_FAILED = "The threat could not be saved.";

function threatSaveFailureText(error: unknown): string {
  return `${SAVE_FAILED} (ref: ${shownReference(error)})`;
}

export function ThreatForm(props: ThreatFormProps) {
  const { threat, adapter, onCancel } = props;
  // The id this form saves under: the threat's own for an edit, a
  // fresh uuid for a new one, picked once when the form opened so
  // every retry writes the same threat.
  const [id] = useState(() => threat?.id ?? crypto.randomUUID());
  const [name, setName] = useState(threat?.name ?? "");
  const [rank, setRank] = useState(threat?.rank ?? "dangerous");
  const [description, setDescription] = useState(threat?.description ?? "");
  const [goal, setGoal] = useState(threat?.goal ?? "");
  const [whenFull, setWhenFull] = useState(threat?.whenFull ?? "");
  const [notes, setNotes] = useState(threat?.notes ?? "");
  const [menaceTicks, setMenaceTicks] = useState(threat?.menaceTicks ?? 0);
  const [sharedWithPlayers, setSharedWithPlayers] = useState(
    threat?.sharedWithPlayers ?? false
  );
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const title =
    props.title ??
    (threat?.id ? `Edit ${threat.name}` : "Add threat");

  const save = async (): Promise<void> => {
    setProblem(null);
    if (name.trim().length === 0) {
      setProblem("A threat needs a name.");
      return;
    }
    setSaving(true);
    try {
      await adapter.save({
        id,
        name,
        rank,
        description,
        goal,
        whenFull,
        notes,
        menaceTicks,
        sharedWithPlayers,
      });
      props.onSaved?.();
    } catch (error) {
      setProblem(threatSaveFailureText(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormFrame
      title={title}
      open
      onSave={() => void save()}
      onCancel={onCancel}
      busy={saving}
      error={problem ?? undefined}
    >
      <Stack
        spacing={2.5}
        sx={{
          // Static labels, as the hand-edit forms use (#743): a
          // floated MUI label is absolutely positioned, so one
          // straddling the frame's scroll area paints over the footer
          // bar instead of clipping with the scroll box.
          "& .MuiInputLabel-root": {
            position: "static",
            transform: "none",
          },
        }}
      >
        <TextField
          label={"Name"}
          value={name}
          size={"small"}
          fullWidth
          onChange={(event) => setName(event.currentTarget.value)}
        />
        <TextField
          select
          label={"Rank"}
          value={rank}
          size={"small"}
          fullWidth
          onChange={(event) => setRank(event.currentTarget.value)}
          SelectProps={{ native: true }}
          sx={{ "& .MuiOutlinedInput-root": { minHeight: 44 } }}
        >
          {THREAT_RANKS.map((oneRank) => (
            <option key={oneRank} value={oneRank}>
              {capitalize(oneRank)}
            </option>
          ))}
        </TextField>
        <TextField
          label={"What players see"}
          value={description}
          size={"small"}
          fullWidth
          multiline
          minRows={2}
          onChange={(event) => setDescription(event.currentTarget.value)}
        />
        <TextField
          label={"Goal"}
          value={goal}
          size={"small"}
          fullWidth
          multiline
          minRows={1}
          onChange={(event) => setGoal(event.currentTarget.value)}
        />
        <TextField
          label={"When the track fills"}
          value={whenFull}
          size={"small"}
          fullWidth
          multiline
          minRows={2}
          onChange={(event) => setWhenFull(event.currentTarget.value)}
        />
        <TextField
          label={"Notes"}
          value={notes}
          size={"small"}
          fullWidth
          multiline
          minRows={2}
          onChange={(event) => setNotes(event.currentTarget.value)}
        />
        <TextField
          select
          label={"Starting menace"}
          value={String(filledBoxes(menaceTicks))}
          size={"small"}
          fullWidth
          helperText={"Boxes filled on the ten-box menace track."}
          onChange={(event) =>
            setMenaceTicks(ticksForBoxes(Number(event.currentTarget.value)))
          }
          SelectProps={{ native: true }}
          sx={{ "& .MuiOutlinedInput-root": { minHeight: 44 } }}
        >
          {Array.from({ length: MENACE_BOXES + 1 }, (_, boxes) => (
            <option key={boxes} value={boxes}>
              {boxes === 1 ? "1 box" : `${boxes} boxes`}
            </option>
          ))}
        </TextField>
        <Stack spacing={0.5}>
          <FormControlLabel
            control={
              <Switch
                checked={sharedWithPlayers}
                onChange={(event) =>
                  setSharedWithPlayers(event.currentTarget.checked)
                }
              />
            }
            label={"Revealed when a campaign starts"}
          />
          <Typography variant={"body2"} color={"text.secondary"}>
            Leave it off to reveal it during play.
          </Typography>
        </Stack>
      </Stack>
    </FormFrame>
  );
}
