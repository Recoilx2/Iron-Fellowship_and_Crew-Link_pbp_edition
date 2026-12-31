import type { SxProps, Theme } from "@mui/material";

/**
 * The `sx` for a standalone link that is a row's title (the Adventures
 * and Rulesets list rows, #1304): inline-flex, no underline until
 * hover. A standalone link is a touch target on a phone, so the
 * shared layout check measures it: size it here, the way the theme
 * sizes the MUI controls (e2e/layoutCheck.ts).
 */
export const standaloneLinkSx: SxProps<Theme> = {
  display: "inline-flex",
  alignItems: "center",
  textDecoration: "none",
  "&:hover": { textDecoration: "underline" },
  minHeight: { xs: 44, sm: "auto" },
  minWidth: { xs: 44, sm: "auto" },
};
