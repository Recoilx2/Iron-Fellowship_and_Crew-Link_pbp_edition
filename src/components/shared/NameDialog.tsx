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

export interface NameDialogProps {
  open: boolean;
  /** The dialog's heading, e.g. "New adventure" or "Copy ruleset". */
  title: string;
  /** The name field's label, e.g. "Adventure name". */
  fieldLabel: string;
  /**
   * The name the field starts with each time the dialog opens: the
   * empty string for a fresh adventure, "Copy of <source>" for a copy.
   */
  initialName: string;
  /** The submit button's label, e.g. "Create" or "Copy". */
  submitLabel: string;
  /**
   * Makes whatever the person named (trimmed, never blank). The dialog
   * stays open, with the submit button busy, until this settles; on
   * success the caller closes the dialog, and a rejection shows
   * `failureText` and keeps the dialog open to retry.
   */
  onSubmit: (name: string) => Promise<void>;
  onClose: () => void;
  /** Shown when `onSubmit` rejects: generic wording plus the "ref:" code. */
  failureText?: string;
}

/**
 * Asks for a name before making something under it (#1304): the one
 * dialog behind New adventure and Copy ruleset. It owns no making
 * itself: the caller's `onSubmit` does the work and, on success, the
 * caller closes the dialog. The name restarts from `initialName`
 * every time the dialog opens, and submit stays off while it is blank.
 */
export function NameDialog(props: NameDialogProps) {
  const {
    open,
    title,
    fieldLabel,
    initialName,
    submitLabel,
    failureText,
    onSubmit,
    onClose,
  } = props;

  const [name, setName] = useState(initialName);
  const [submitting, setSubmitting] = useState(false);
  const [failed, setFailed] = useState(false);
  const titleId = useId();

  useEffect(() => {
    if (open) {
      setName(initialName);
      setFailed(false);
    }
  }, [open, initialName]);

  const trimmed = name.trim();

  const handleSubmit = async (evt: FormEvent) => {
    evt.preventDefault();
    if (!trimmed || submitting) {
      return;
    }
    setSubmitting(true);
    setFailed(false);
    try {
      await onSubmit(trimmed);
    } catch {
      setFailed(true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={submitting ? undefined : onClose}
      aria-labelledby={titleId}
      fullWidth
      maxWidth={"xs"}
    >
      <form onSubmit={handleSubmit}>
        <DialogTitleWithCloseButton onClose={onClose} titleId={titleId}>
          {title}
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
            label={fieldLabel}
            value={name}
            onChange={(evt) => setName(evt.target.value)}
            margin={"dense"}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} color={"inherit"} disabled={submitting}>
            Cancel
          </Button>
          <LoadingButton
            type={"submit"}
            variant={"contained"}
            loading={submitting}
            disabled={!trimmed}
          >
            {submitLabel}
          </LoadingButton>
        </DialogActions>
      </form>
    </Dialog>
  );
}
