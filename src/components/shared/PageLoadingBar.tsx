import { LinearProgress } from "@mui/material";

/**
 * The full-width loading bar a page shows while its first read is in
 * flight (#389), pinned above the page content.
 */
export function PageLoadingBar() {
  return (
    <LinearProgress
      sx={{
        width: "100vw",
        position: "absolute",
        left: 0,
        marginTop: -3,
      }}
    />
  );
}
