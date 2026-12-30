import {
  Alert,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  TextField,
} from "@mui/material";
import { LoadingButton } from "@mui/lab";
import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { DialogTitleWithCloseButton } from "components/shared/DialogTitleWithCloseButton";

export interface NewAdventureDialogProps {
  open: boolean;
  /**
   * Makes the adventure under the name the person chose (trimmed, never
   * blank) and opens its page. The dialog stays open, with Create busy,
   * until this settles; a rejection shows `failureText` and keeps the
   * dialog open to retry.
   */
  onCreate: (name: string) => Promise<void>;
  onClose: () => void;
  /** Shown when `onCreate` rejects: generic wording plus the "ref:" code. */
  failureText?: string;
}

/**
 * Asks for a new adventure's name (#733): New adventure on the
 * Adventures page opens it, and Create makes the adventure and lands
 * on its page. It owns no creating itself: the caller's `onCreate`
 * does the work and, on success, the caller closes the dialog and
 * navigates. Create stays off while the name is blank.
 */
export function NewAdventureDialog(props: NewAdventureDialogProps) {
  const { open, onCreate, onClose, failureText } = props;

  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  const [failed, setFailed] = useState(false);
  const titleId = useId();

  useEffect(() => {
    if (open) {
      setName("");
      setFailed(false);
    }
  }, [open]);

  const trimmed = name.trim();

  const handleSubmit = async (evt: FormEvent) => {
    evt.preventDefault();
    if (!trimmed || creating) {
      return;
    }
    setCreating(true);
    setFailed(false);
    try {
      await onCreate(trimmed);
    } catch {
      setFailed(true);
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={creating ? undefined : onClose}
      aria-labelledby={titleId}
      fullWidth
      maxWidth={"xs"}
    >
      <form onSubmit={handleSubmit}>
        <DialogTitleWithCloseButton onClose={onClose} titleId={titleId}>
          New adventure
        </DialogTitleWithCloseButton>
        <DialogContent>
          {failed && failureText && (
            <Alert severity={"error"} sx={{ mb: 2 }}>
              {failureText}
            </Alert>
          )}
          <TextField
            autoFocus
            fullWidth
            label={"Adventure name"}
            value={name}
            onChange={(evt) => setName(evt.target.value)}
            margin={"dense"}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} color={"inherit"} disabled={creating}>
            Cancel
          </Button>
          <LoadingButton
            type={"submit"}
            variant={"contained"}
            loading={creating}
            disabled={!trimmed}
          >
            Create
          </LoadingButton>
        </DialogActions>
      </form>
    </Dialog>
  );
}
