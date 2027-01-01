import {
  Box,
  Button,
  FormControlLabel,
  MenuItem,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import { useState } from "react";
import { useConfirm } from "material-ui-confirm";
import { FormFrame } from "components/shared/FormFrame";
import { shownReference } from "functions/errorReference";
import type { PlaysetPictureTableRow } from "api-calls/playsets/adventureKinds/pictureKind";
import {
  PICTURE_KIND_CHIPS,
  PictureIsAllHandoutHolds,
  type PictureFormAdapter,
  type PictureFormValues,
} from "api-calls/playsets/playsetPictures";
import { usePictureImageUrl } from "./usePictureImageUrl";
import {
  MAX_PICTURE_TAG_LENGTH,
  pictureTagsFromText,
  tooLongPictureTag,
} from "./pictureTags";

/**
 * The one picture form (#843, spec #708): the picture full size, its
 * caption, its tags (free text, each up to 50 characters), its kind
 * and "Revealed when a campaign starts", off by default. Both sides
 * of the app show it — the adventure's library and, later, the
 * campaign's Pictures tab — so it takes the picture and an adapter
 * that saves and deletes for its side.
 *
 * Delete asks first, then deletes through the adapter. A refusal the
 * reader can act on (the picture is all a handout holds) is shown as
 * it is, naming the handout; anything else keeps the generic message
 * with the failure's reference, as every failure does.
 */

export interface PictureFormProps {
  picture: PlaysetPictureTableRow;
  adapter: PictureFormAdapter;
  /** Closes the form; the caller reloads its library. */
  onClose: () => void;
}

export function PictureForm(props: PictureFormProps) {
  const { picture, adapter, onClose } = props;
  const confirm = useConfirm();
  const imageUrl = usePictureImageUrl(picture, "file");
  const [caption, setCaption] = useState(picture.caption);
  const [tagsText, setTagsText] = useState(picture.tags.join(", "));
  const [kind, setKind] = useState(picture.kind);
  const [revealed, setRevealed] = useState(picture.shared_with_players);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);

  const name = picture.caption || picture.original_file_name;

  const handleSave = () => {
    const tags = pictureTagsFromText(tagsText);
    const tooLong = tooLongPictureTag(tags);
    if (tooLong) {
      setError(
        `Each tag can be at most ${MAX_PICTURE_TAG_LENGTH} characters; "${tooLong}" is longer.`
      );
      return;
    }
    const values: PictureFormValues = { caption, tags, kind, revealed };
    setBusy(true);
    setError(undefined);
    adapter
      .save(values)
      .then(onClose)
      .catch((e: unknown) => {
        setError(`Failed to save the picture. (ref: ${shownReference(e)})`);
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const handleDelete = () => {
    const remove = adapter.remove;
    if (!remove) {
      return;
    }
    confirm({
      title: `Delete ${name}`,
      description:
        "Are you sure you want to delete this picture? Its file leaves the library with it. This cannot be undone.",
      confirmationText: "Delete",
      confirmationButtonProps: { variant: "contained", color: "error" },
    })
      .then(async () => {
        setBusy(true);
        setError(undefined);
        try {
          await remove();
          onClose();
        } catch (e) {
          setError(
            e instanceof PictureIsAllHandoutHolds
              ? e.message
              : `Failed to delete the picture. (ref: ${shownReference(e)})`
          );
        } finally {
          setBusy(false);
        }
      })
      .catch(() => {
        // The reader cancelled: nothing was deleted.
      });
  };

  return (
    <FormFrame
      title={`Edit ${name}`}
      open
      onSave={handleSave}
      onCancel={onClose}
      busy={busy}
      error={error}
    >
      <Stack spacing={2}>
        {imageUrl && (
          <Box
            component={"img"}
            src={imageUrl}
            alt={name}
            sx={{
              display: "block",
              maxWidth: "100%",
              maxHeight: "50vh",
              mx: "auto",
              objectFit: "contain",
            }}
          />
        )}
        <TextField
          label={"Caption"}
          value={caption}
          onChange={(event) => setCaption(event.target.value)}
          fullWidth
          multiline
          minRows={2}
        />
        <TextField
          label={"Tags"}
          value={tagsText}
          onChange={(event) => setTagsText(event.target.value)}
          helperText={`Separate tags with commas. Each can be up to ${MAX_PICTURE_TAG_LENGTH} characters.`}
          fullWidth
        />
        <TextField
          label={"Kind"}
          value={kind}
          onChange={(event) => setKind(event.target.value as typeof kind)}
          select
          fullWidth
        >
          {PICTURE_KIND_CHIPS.filter((chip) => chip.value !== "all").map(
            (chip) => (
              <MenuItem key={chip.value} value={chip.value}>
                {chip.label}
              </MenuItem>
            )
          )}
        </TextField>
        <FormControlLabel
          control={
            <Switch
              checked={revealed}
              onChange={(event) => setRevealed(event.target.checked)}
              inputProps={{
                "aria-label": "Revealed when a campaign starts",
              }}
            />
          }
          label={"Revealed when a campaign starts"}
        />
        {adapter.remove && (
          <Box>
            <Button
              variant={"outlined"}
              color={"error"}
              onClick={handleDelete}
              disabled={busy}
              sx={{ minHeight: 44 }}
            >
              Delete picture
            </Button>
          </Box>
        )}
        <Typography
          variant={"body2"}
          color={"text.secondary"}
          sx={{ overflowWrap: "anywhere" }}
        >
          {`File: ${picture.original_file_name || picture.storage_name}`}
        </Typography>
      </Stack>
    </FormFrame>
  );
}
