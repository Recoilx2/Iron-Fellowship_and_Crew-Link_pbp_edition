import { Box, Typography } from "@mui/material";

/**
 * The builder page's conversation area (#314): a placeholder in the
 * three-area layout. Later builder tickets fill it with the streamed
 * conversation against the builder server.
 */
export function BuilderConversationArea() {
  return (
    <Box component={"section"} aria-label={"Conversation"} sx={{ flex: "2 1 320px" }}>
      <Typography variant={"h6"} component={"h2"}>
        Conversation
      </Typography>
      <Typography color={"text.secondary"}>
        The builder conversation will appear here.
      </Typography>
    </Box>
  );
}
