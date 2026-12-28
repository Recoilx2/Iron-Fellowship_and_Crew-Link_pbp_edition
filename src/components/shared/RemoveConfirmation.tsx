import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
} from "@mui/material";
import { usageSentences, type UsageInWordsInput } from "functions/usageInWords";

export interface RemoveConfirmationProps {
  open: boolean;
  /** The name of the item being removed, e.g. a move's name. */
  itemName: string;
  /**
   * Who uses the item's ruleset, in the shared usage list's shape, or null
   * when it could not be read: the sentences naming them come from
   * `usageSentences`, the one wording every usage surface shares (#728).
   */
  usage: UsageInWordsInput | null;
  /** What removing the item means for those games, in the caller's words. */
  consequence: string;
  /** The confirm button's text. Defaults to "Remove". */
  confirmLabel?: string;
  /** The removal is running: both buttons are disabled. */
  busy?: boolean;
  /** A refusal of the removal, shown in the dialog so nothing is lost. */
  error?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * The one confirmation for removing something from a ruleset (#737): it
 * names the item, lists the campaigns and characters on the ruleset in
 * the shared usage wording, says what the removal means for them, and
 * removes only on Confirm. The move, oracle table and asset hand edits
 * share it, so each names who is affected the same way.
 */
export function RemoveConfirmation(props: RemoveConfirmationProps) {
  const {
    open,
    itemName,
    usage,
    consequence,
    confirmLabel = "Remove",
    busy = false,
    error,
    onConfirm,
    onCancel,
  } = props;
  const sentences = usage ? usageSentences(usage) : [];

  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onCancel}
      fullWidth
      maxWidth={"xs"}
    >
      <DialogTitle>{`Remove ${itemName}?`}</DialogTitle>
      <DialogContent>
        {sentences.map((sentence) => (
          <DialogContentText
            key={sentence}
            sx={{ overflowWrap: "anywhere" }}
          >
            {sentence}
          </DialogContentText>
        ))}
        <DialogContentText sx={{ overflowWrap: "anywhere" }}>
          {consequence}
        </DialogContentText>
        {error ? (
          <DialogContentText color={"error"} role={"alert"} sx={{ mt: 2 }}>
            {error}
          </DialogContentText>
        ) : null}
      </DialogContent>
      <DialogActions>
        <Button
          color={"inherit"}
          disabled={busy}
          sx={{ minHeight: 44, minWidth: 44 }}
          onClick={onCancel}
        >
          Cancel
        </Button>
        <Button
          variant={"contained"}
          color={"error"}
          disabled={busy}
          sx={{ minHeight: 44, minWidth: 44 }}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
