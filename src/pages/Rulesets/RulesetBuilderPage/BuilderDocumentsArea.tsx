import { Box, Typography } from "@mui/material";

/**
 * The builder page's documents area (#314): a placeholder in the
 * three-area layout. Later builder tickets fill it with the ruleset's
 * uploaded documents.
 */
export function BuilderDocumentsArea() {
  return (
    <Box component={"section"} aria-label={"Documents"} sx={{ flex: "1 1 240px" }}>
      <Typography variant={"h6"} component={"h2"}>
        Documents
      </Typography>
      <Typography color={"text.secondary"}>
        Uploaded documents will appear here.
      </Typography>
    </Box>
  );
}
