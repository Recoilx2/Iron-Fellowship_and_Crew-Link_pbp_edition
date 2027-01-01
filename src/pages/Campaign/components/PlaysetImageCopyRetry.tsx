import { Alert, Box, Button } from "@mui/material";
import { PendingPlaysetImageCopy } from "./usePlaysetImageCopyRetry";

function imageFileName(path: string): string {
  return path.split("/").pop() ?? path;
}

export interface PlaysetImageCopyRetryProps {
  pendingCopy: PendingPlaysetImageCopy;
  copying: boolean;
  onRetry: () => void;
}

/** The missing-pictures alert and its Retry (#373, shared by the
 *  create-campaign dialog and the New campaign steps, #731), naming
 *  only the pictures that did not copy yet. */
export function PlaysetImageCopyRetry(props: PlaysetImageCopyRetryProps) {
  const { pendingCopy, copying, onRetry } = props;
  return (
    <Alert severity={"error"}>
      {pendingCopy.failedCopies.length > 0
        ? `These images did not copy yet: ${[
            ...new Set(
              pendingCopy.failedCopies.map((copy) =>
                imageFileName(copy.targetPath)
              )
            ),
          ].join(", ")}.`
        : "The images copied, but recording that didn't finish."}{" "}
      Retry copies only what is missing.
      <Box sx={{ mt: 1 }}>
        <Button
          variant={"contained"}
          disabled={copying}
          onClick={onRetry}
          sx={{ minHeight: 44, minWidth: 44 }}
        >
          {"Retry"}
        </Button>
      </Box>
    </Alert>
  );
}
