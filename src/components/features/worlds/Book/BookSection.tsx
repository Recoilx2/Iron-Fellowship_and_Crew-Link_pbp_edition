import { Box, Typography } from "@mui/material";

/**
 * The world's Book tab for GMs (#803): empty for now, with the
 * no-source-book state. The book ticket fills this section; the
 * whole tab is GM-only -- the tab that hosts it only renders for a
 * world GM.
 */
export function BookSection() {
  return (
    <Box sx={{ p: 2 }}>
      <Typography color="text.secondary">
        {"No source book: this campaign didn't start from an adventure with one."}
      </Typography>
    </Box>
  );
}
