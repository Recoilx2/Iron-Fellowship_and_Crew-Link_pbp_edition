import {
  FormControlLabel,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import { useState } from "react";
import { FormFrame } from "components/shared/FormFrame";
import { shownReference } from "functions/errorReference";
import type {
  HandoutFormAdapter,
  HandoutFormDraft,
  HandoutFormHandout,
} from "./handoutFormTypes";

export type {
  HandoutFormAdapter,
  HandoutFormDraft,
  HandoutFormHandout,
} from "./handoutFormTypes";

/** The refusal a handout with nothing to show gets (#841). */
export const HANDOUT_NEEDS_CONTENT =
  "A handout needs text, a picture or both.";

/** The generic wording a failed save shows, with the logged reference. */
const SAVE_FAILED = "Failed to save the handout.";

/**
 * The one handout form (#841): a handout's title, its Markdown text
 * and whether it is revealed when a campaign starts, in the shared
 * form frame. It knows nothing about where the handout lives: the
 * host passes the handout it opened (whose id every save writes
 * under, so a retry updates rather than copies) and the adapter that
 * saves it -- the adventure's today, a campaign's copy later, both
 * built on the handout kind definition. The picture field comes with
 * the library picker ticket; until then a handout that already shows
 * a picture counts as content, and a save leaves the stored picture
 * as it stands.
 *
 * A handout needs text or a picture: saving one with neither shows
 * the message and writes nothing. A failed save keeps every field and
 * shows the generic message with the failure's reference, never the
 * failure's own words.
 */
export function HandoutForm(props: {
  /** The handout as the form opens it; its id is the one every save writes under. */
  handout: HandoutFormHandout;
  /** Where the save goes. */
  adapter: HandoutFormAdapter;
  /** The frame's title, e.g. "Add handout" or "Edit A letter from the abbot". */
  title: string;
  /** The save landed; the host closes the form and reloads the section. */
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { handout, adapter, onSaved, onCancel } = props;
  const [title, setTitle] = useState(handout.title);
  const [text, setText] = useState(handout.text);
  const [revealed, setRevealed] = useState(!handout.hidden);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);

  const save = async () => {
    if (text.trim() === "" && !handout.pictureId) {
      setProblem(HANDOUT_NEEDS_CONTENT);
      return;
    }
    setProblem(undefined);
    setSaving(true);
    const draft: HandoutFormDraft = {
      id: handout.id,
      title: title.trim(),
      text,
      hidden: !revealed,
    };
    try {
      await adapter.save(draft);
      onSaved();
    } catch (e) {
      setProblem(`${SAVE_FAILED} (ref: ${shownReference(e)})`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <FormFrame
      title={props.title}
      open
      onSave={() => void save()}
      onCancel={onCancel}
      busy={saving}
      error={problem}
    >
      <Stack
        spacing={2.5}
        sx={{
          // Static labels, as the other hand forms do (#743): a
          // floated MUI label is absolutely positioned, so one
          // straddling the bottom of the frame's scroll area paints
          // over the footer bar instead of clipping with the box.
          "& .MuiInputLabel-root": {
            position: "static",
            transform: "none",
          },
        }}
      >
        <TextField
          label={"Title"}
          value={title}
          size={"small"}
          fullWidth
          onChange={(event) => setTitle(event.currentTarget.value)}
        />
        <TextField
          label={"Text"}
          value={text}
          size={"small"}
          fullWidth
          multiline
          minRows={5}
          helperText={"Markdown."}
          onChange={(event) => setText(event.currentTarget.value)}
        />
        <Stack spacing={0.5}>
          <FormControlLabel
            control={
              <Switch
                checked={revealed}
                onChange={(event) => setRevealed(event.currentTarget.checked)}
              />
            }
            label={"Revealed when a campaign starts"}
          />
          <Typography variant={"body2"} color={"text.secondary"}>
            {"Leave it off to reveal it during play."}
          </Typography>
        </Stack>
      </Stack>
    </FormFrame>
  );
}
