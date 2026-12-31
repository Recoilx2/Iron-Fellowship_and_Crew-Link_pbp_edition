import { Box, Typography } from "@mui/material";

/**
 * The world's Pictures tab for GMs (#803): empty for now. The
 * pictures ticket fills this section; the whole tab is GM-only --
 * the tab that hosts it only renders for a world GM.
 */
export function PicturesSection() {
  return (
    <Box sx={{ p: 2 }}>
      <Typography color="text.secondary">No pictures yet.</Typography>
    </Box>
  );
}
