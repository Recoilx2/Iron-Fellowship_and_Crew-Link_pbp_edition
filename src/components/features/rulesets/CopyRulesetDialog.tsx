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

export interface CopyRulesetDialogProps {
  open: boolean;
  /** The ruleset being copied; the name starts as "Copy of <name>". */
  sourceName: string;
  /**
   * Makes the copy under the name the person chose (trimmed, never
   * blank). The dialog stays open, with Copy busy, until this settles;
   * a rejection shows `failureText` and keeps the dialog open to retry.
   */
  onCopy: (name: string) => Promise<void>;
  onClose: () => void;
  /** Shown when `onCopy` rejects: generic wording plus the "ref:" code. */
  failureText?: string;
}

/**
 * Asks for a new ruleset's name before copying one (#726), shared by the
 * ruleset page and, later, the Rulesets page. The name starts as
 * "Copy of <source>" each time the dialog opens, and Copy stays off
 * while it is blank. It owns no copying itself: the caller's `onCopy`
 * does the work and, on success, the caller closes the dialog.
 */
export function CopyRulesetDialog(props: CopyRulesetDialogProps) {
  const { open, sourceName, onCopy, onClose, failureText } = props;

  const [name, setName] = useState(`Copy of ${sourceName}`);
  const [copying, setCopying] = useState(false);
  const [failed, setFailed] = useState(false);
  const titleId = useId();

  useEffect(() => {
    if (open) {
      setName(`Copy of ${sourceName}`);
      setFailed(false);
    }
  }, [open, sourceName]);

  const trimmed = name.trim();

  const handleSubmit = async (evt: FormEvent) => {
    evt.preventDefault();
    if (!trimmed || copying) {
      return;
    }
    setCopying(true);
    setFailed(false);
    try {
      await onCopy(trimmed);
    } catch {
      setFailed(true);
    } finally {
      setCopying(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={copying ? undefined : onClose}
      aria-labelledby={titleId}
      fullWidth
      maxWidth={"xs"}
    >
      <form onSubmit={handleSubmit}>
        <DialogTitleWithCloseButton onClose={onClose} titleId={titleId}>
          Copy ruleset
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
            label={"New ruleset name"}
            value={name}
            onChange={(evt) => setName(evt.target.value)}
            margin={"dense"}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} color={"inherit"} disabled={copying}>
            Cancel
          </Button>
          <LoadingButton
            type={"submit"}
            variant={"contained"}
            loading={copying}
            disabled={!trimmed}
          >
            Copy
          </LoadingButton>
        </DialogActions>
      </form>
    </Dialog>
  );
}
