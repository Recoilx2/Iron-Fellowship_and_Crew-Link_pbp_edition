import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import { DialogTitleWithCloseButton } from "components/shared/DialogTitleWithCloseButton";
import { useIsMobile } from "hooks/useIsMobile";
import { logError } from "functions/errorReference";
import {
  importFailureText,
  importPackage,
  importProgressText,
  packageCountText,
  readPackage,
  type ImportProgress,
  type PackageFiles,
  type PackageSummary,
} from "api-calls/playsets/importPackage";
import {
  PackageZipError,
  readPackageZipFile,
  zipSizeWarning,
} from "api-calls/playsets/packageZip";

export interface PackageImportDialogProps {
  open: boolean;
  /** The zip the person picked or dropped, or null while none is chosen. */
  file: File | null;
  onClose: () => void;
  /** The import finished: the new adventure's id, to open. */
  onImported: (playsetId: string) => void;
}

type State =
  | { status: "reading" }
  | { status: "problems"; problems: string[] }
  | {
      status: "ready";
      files: PackageFiles;
      summary: PackageSummary;
      warnings: string[];
    }
  | { status: "importing"; progress?: ImportProgress }
  | { status: "failed"; text: string };

/**
 * The Import adventure dialog (#871, user stories 15 and 16): a zip
 * goes in, and it comes back either as every problem at once — each
 * naming the file, the item and the field, with nothing created —
 * or as a summary of what the package holds with the warnings and an
 * Import button. Import creates the adventure, uploads its pictures
 * four at a time, stages the prepared document, applies it in one
 * call and opens the new adventure; a failure after creation leaves
 * nothing behind and shows the generic message with its "ref:" code.
 *
 * The reading, the checks and the import are the pipeline's
 * (`importPackage`), so the folder import (#872) reuses them whole.
 * Nothing here waits on a timer: the progress line reports what the
 * pipeline is doing, and the dialog only moves on when it answers.
 */
export function PackageImportDialog(props: PackageImportDialogProps) {
  const { open, file, onClose, onImported } = props;
  const isMobile = useIsMobile();
  const [state, setState] = useState<State>({ status: "reading" });

  // Read the package as soon as it opens: the zip unpacks in the
  // browser, then the reader and the checks run over its files.
  useEffect(() => {
    if (!open) {
      return;
    }
    setState({ status: "reading" });
    if (file === null) {
      setState({ status: "problems", problems: ["No zip was chosen."] });
      return;
    }
    let cancelled = false;
    readPackageZipFile(file)
      .then(async (archive) => {
        const read = await readPackage({ files: archive.files });
        if (cancelled) return;
        if ("problems" in read) {
          setState({ status: "problems", problems: read.problems });
          return;
        }
        const sizeWarning = zipSizeWarning(archive.sizeBytes);
        setState({
          status: "ready",
          files: archive.files,
          summary: read.summary,
          warnings:
            sizeWarning === null ? read.warnings : [...read.warnings, sizeWarning],
        });
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        // The zip's own problems are the person's to fix, so they are
        // shown in full rather than behind a reference, and not logged
        // as a failure: a file that is not a package is not an error
        // in the app. Anything else is unexpected and stays generic.
        if (error instanceof PackageZipError) {
          setState({ status: "problems", problems: [error.message] });
          return;
        }
        logError("PackageImportDialog read", error);
        setState({ status: "failed", text: importFailureText(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [open, file]);

  const startImport = async (files: PackageFiles) => {
    setState({ status: "importing" });
    try {
      const result = await importPackage({
        files,
        onProgress: (progress) =>
          setState({ status: "importing", progress }),
      });
      onImported(result.playsetId);
    } catch (error) {
      setState({ status: "failed", text: importFailureText(error) });
    }
  };

  const busy = state.status === "reading" || state.status === "importing";

  return (
    <Dialog
      open={open}
      // Escape and a backdrop tap close it only when nothing is
      // running: an import in flight must not be thrown away.
      onClose={() => {
        if (!busy) onClose();
      }}
      fullScreen={isMobile}
      fullWidth={!isMobile}
      maxWidth={"sm"}
    >
      {isMobile ? (
        <DialogTitleWithCloseButton
          onClose={() => {
            if (!busy) onClose();
          }}
        >
          Import adventure
        </DialogTitleWithCloseButton>
      ) : (
        <DialogTitle>Import adventure</DialogTitle>
      )}
      <DialogContent>
        {state.status === "reading" && (
          <Stack direction={"row"} spacing={2} alignItems={"center"}>
            <CircularProgress size={20} />
            <Typography>{"Reading the package…"}</Typography>
          </Stack>
        )}
        {state.status === "problems" && (
          <Stack spacing={2}>
            <Typography>
              {
                "This package can't be imported yet. Nothing has been created."
              }
            </Typography>
            <Box
              component={"ul"}
              aria-label={"Package problems"}
              sx={{ m: 0, pl: 3, overflowWrap: "anywhere" }}
            >
              {state.problems.map((problem) => (
                <Typography
                  key={problem}
                  component={"li"}
                  variant={"body2"}
                  sx={{ mb: 1 }}
                >
                  {problem}
                </Typography>
              ))}
            </Box>
          </Stack>
        )}
        {state.status === "ready" && (
          <Stack spacing={2}>
            <Typography component={"p"}>
              {`This package holds ${state.summary.name}.`}
            </Typography>
            <Box
              component={"ul"}
              aria-label={"Package contents"}
              sx={{ m: 0, pl: 3 }}
            >
              {state.summary.counts.map((entry) => (
                <Typography key={entry.kind} component={"li"} variant={"body2"}>
                  {packageCountText(entry)}
                </Typography>
              ))}
            </Box>
            {state.warnings.map((warning) => (
              <Alert key={warning} severity={"warning"}>
                {warning}
              </Alert>
            ))}
            <Typography variant={"body2"} color={"text.secondary"}>
              {
                "Importing creates a new adventure of your own. Everything in it starts hidden until you reveal it in a campaign."
              }
            </Typography>
          </Stack>
        )}
        {state.status === "importing" && (
          <Stack direction={"row"} spacing={2} alignItems={"center"}>
            <CircularProgress size={20} />
            <Typography role={"status"}>
              {state.progress
                ? importProgressText(state.progress)
                : "Creating the adventure…"}
            </Typography>
          </Stack>
        )}
        {state.status === "failed" && (
          <Alert severity={"error"} role={"alert"}>
            {state.text}
          </Alert>
        )}
      </DialogContent>
      <DialogActions sx={{ p: 2, gap: 1 }}>
        {state.status === "ready" ? (
          <>
            <Button onClick={onClose} sx={{ minHeight: 44, minWidth: 44 }}>
              Cancel
            </Button>
            <Button
              variant={"contained"}
              onClick={() => void startImport(state.files)}
              sx={{ minHeight: 44, minWidth: 44 }}
            >
              Import
            </Button>
          </>
        ) : (
          <Button
            onClick={onClose}
            disabled={busy}
            sx={{ minHeight: 44, minWidth: 44 }}
          >
            Close
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
