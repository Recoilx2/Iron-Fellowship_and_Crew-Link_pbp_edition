import { Box, Typography } from "@mui/material";

/**
 * The world's Threats tab for GMs (#803): empty for now. The threats
 * ticket fills this section; the whole tab is GM-only -- the tab that
 * hosts it only renders for a world GM.
 */
export function ThreatsSection() {
  return (
    <Box sx={{ p: 2 }}>
      <Typography color="text.secondary">No threats yet.</Typography>
    </Box>
  );
}
