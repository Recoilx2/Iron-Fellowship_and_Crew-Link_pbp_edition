import {
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogTitle,
  Typography,
} from "@mui/material";
import { PropsWithChildren } from "react";
import { DialogTitleWithCloseButton } from "./DialogTitleWithCloseButton";
import { useIsMobile } from "hooks/useIsMobile";

export interface FormFrameProps extends PropsWithChildren {
  title: string;
  open: boolean;
  /** Save was pressed. Not called again while `busy` is true. */
  onSave: () => void;
  /** Cancel, the close button, or Escape. The caller decides what closes. */
  onCancel: () => void;
  /** The save is running: Save shows a spinner and cannot be pressed again. */
  busy?: boolean;
  /** A refusal or error, shown directly above the bottom bar. */
  error?: string;
}

/**
 * The one frame for every hand-edit form: a centred dialog from `sm` up, full
 * screen on a phone. The title sits at the top, the children scroll in the
 * middle, and Cancel and Save sit in a bar below the scrolling area (a sibling
 * of it, not an overlay) so the bar never hides a field. The frame knows
 * nothing about what the form edits; it sets no touch size, which the setup
 * pages carry through the page frame's setup flag.
 */
export function FormFrame(props: FormFrameProps) {
  const { title, open, onSave, onCancel, busy = false, error, children } = props;
  const isMobile = useIsMobile();

  return (
    <Dialog
      open={open}
      fullScreen={isMobile}
      fullWidth={!isMobile}
      maxWidth={"sm"}
      // Escape closes through the caller; a stray tap on the backdrop must not
      // throw away what was typed.
      onClose={(_, reason) => {
        if (reason === "escapeKeyDown") onCancel();
      }}
    >
      {isMobile ? (
        <DialogTitleWithCloseButton onClose={onCancel}>
          {title}
        </DialogTitleWithCloseButton>
      ) : (
        <DialogTitle>{title}</DialogTitle>
      )}
      <Box
        data-testid={"form-frame-content"}
        sx={{ flex: "1 1 auto", minHeight: 0, overflowY: "auto", p: 2 }}
      >
        {children}
      </Box>
      <Box data-testid={"form-frame-footer"} sx={{ flexShrink: 0 }}>
        {error ? (
          <Typography
            role={"alert"}
            color={"error"}
            variant={"body2"}
            sx={{ px: 2, pb: 1 }}
          >
            {error}
          </Typography>
        ) : null}
        <Box
          data-testid={"form-frame-bar"}
          sx={(theme) => ({
            display: "flex",
            gap: 1,
            p: 2,
            justifyContent: "flex-end",
            borderTop: `1px solid ${theme.palette.divider}`,
            ...(isMobile && { "& > button": { flex: 1 } }),
          })}
        >
          <Button
            variant={"text"}
            onClick={onCancel}
            sx={{ minHeight: 44, minWidth: 44 }}
          >
            Cancel
          </Button>
          <Button
            variant={"contained"}
            color={"primary"}
            sx={{ minHeight: 44, minWidth: 44 }}
            disabled={busy}
            aria-busy={busy || undefined}
            startIcon={
              busy ? <CircularProgress size={16} color={"inherit"} /> : undefined
            }
            onClick={() => {
              if (!busy) onSave();
            }}
          >
            Save
          </Button>
        </Box>
      </Box>
    </Dialog>
  );
}
