import { Box, Paper, Typography } from "@mui/material";
import type { ReactNode } from "react";

/**
 * A white panel with a 1 px border and no nesting (#726): its heading,
 * then its body. The tabbed panel passes no heading of its own. The
 * title row is the design system's 52 px (docs/design/DESIGN.md) and
 * holds an optional action opposite the heading (#729), the way the
 * Rulesets page's Expansions panel holds New expansion.
 */
export function RulesetPanel(props: {
  headingId?: string;
  heading?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const { headingId, heading, action, children } = props;

  return (
    <Paper
      variant={"outlined"}
      component={"section"}
      aria-labelledby={heading ? headingId : undefined}
      sx={{ bgcolor: "background.paper", overflow: "hidden", mb: 3 }}
    >
      {heading && (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 1,
            minHeight: "52px",
            pl: 2,
            pr: action ? 1 : 2,
            borderBottom: 1,
            borderColor: "divider",
          }}
        >
          <Typography
            variant={"h6"}
            component={"h2"}
            id={headingId}
            fontFamily={(theme) => theme.fontFamilyTitle}
          >
            {heading}
          </Typography>
          {action}
        </Box>
      )}
      <Box>{children}</Box>
    </Paper>
  );
}
