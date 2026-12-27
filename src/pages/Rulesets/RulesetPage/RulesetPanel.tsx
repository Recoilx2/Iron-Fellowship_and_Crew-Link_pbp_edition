import { Box, Paper, Typography } from "@mui/material";
import type { ReactNode } from "react";

/**
 * A white panel with a 1 px border and no nesting (#726): its heading,
 * then its body. The tabbed panel passes no heading of its own.
 */
export function RulesetPanel(props: {
  headingId?: string;
  heading?: string;
  children: ReactNode;
}) {
  const { headingId, heading, children } = props;

  return (
    <Paper
      variant={"outlined"}
      component={"section"}
      aria-labelledby={heading ? headingId : undefined}
      sx={{ bgcolor: "background.paper", overflow: "hidden", mb: 3 }}
    >
      {heading && (
        <Typography
          variant={"h6"}
          component={"h2"}
          id={headingId}
          fontFamily={(theme) => theme.fontFamilyTitle}
          sx={{ px: 2, py: 1.5, borderBottom: 1, borderColor: "divider" }}
        >
          {heading}
        </Typography>
      )}
      <Box>{children}</Box>
    </Paper>
  );
}
