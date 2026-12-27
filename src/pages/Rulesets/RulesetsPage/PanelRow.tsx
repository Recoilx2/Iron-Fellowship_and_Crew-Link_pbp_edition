import { Box, Button, Menu, MenuItem, Stack, Typography } from "@mui/material";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useIsMobile } from "hooks/useIsMobile";

/** One action on a panel row, rendered as a button or a menu item. */
export interface PanelRowAction {
  key: string;
  label: string;
  ariaLabel: string;
  href?: string;
  disabled?: boolean;
  color?: "error";
  onClick?: () => void;
}

/**
 * A row in one of the Rulesets page's panels (#729): the name, linking to
 * the row's page, a one-line summary, then the row's actions. On a phone
 * the actions collapse into one "more" menu per row so nothing sits
 * off-screen; on wider screens they stay the small outlined buttons they
 * have always been. A row with no actions renders none.
 */
export function PanelRow(props: {
  name: string;
  summary: string;
  /** The page address the name opens. */
  to: string;
  actions: PanelRowAction[];
}) {
  const { name, summary, to, actions } = props;

  return (
    <Box
      component={"li"}
      sx={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 2,
        py: 1.5,
        px: 2,
      }}
    >
      <Stack sx={{ minWidth: 0 }}>
        <Typography variant={"subtitle1"} component={"h2"}>
          <Typography
            component={Link}
            to={to}
            color={"inherit"}
            sx={{
              display: "inline-flex",
              alignItems: "center",
              textDecoration: "none",
              "&:hover": { textDecoration: "underline" },
              // A standalone link is a touch target on a phone, so the
              // shared layout check measures it: size it here, the way
              // the theme sizes the MUI controls (e2e/layoutCheck.ts).
              minHeight: { xs: 44, sm: "auto" },
              minWidth: { xs: 44, sm: "auto" },
            }}
          >
            {name}
          </Typography>
        </Typography>
        <Typography variant={"body2"} color={"text.secondary"}>
          {summary}
        </Typography>
      </Stack>
      <RowActions name={name} actions={actions} />
    </Box>
  );
}

function RowActions(props: { name: string; actions: PanelRowAction[] }) {
  const { name, actions } = props;
  const isMobile = useIsMobile();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  if (actions.length === 0) {
    return null;
  }

  if (isMobile) {
    return (
      <>
        <Button
          variant={"outlined"}
          size={"small"}
          aria-label={`More actions for ${name}`}
          endIcon={<MoreVertIcon />}
          onClick={(event) => setAnchor(event.currentTarget)}
        >
          More
        </Button>
        <Menu
          anchorEl={anchor}
          open={Boolean(anchor)}
          onClose={() => setAnchor(null)}
        >
          {actions.map((action) =>
            action.href ? (
              <MenuItem
                key={action.key}
                component={"a"}
                href={action.href}
                aria-label={action.ariaLabel}
                onClick={() => setAnchor(null)}
              >
                {action.label}
              </MenuItem>
            ) : (
              <MenuItem
                key={action.key}
                aria-label={action.ariaLabel}
                disabled={action.disabled}
                onClick={() => {
                  setAnchor(null);
                  action.onClick?.();
                }}
                sx={
                  action.color === "error" ? { color: "error.main" } : undefined
                }
              >
                {action.label}
              </MenuItem>
            )
          )}
        </Menu>
      </>
    );
  }

  return (
    <Stack
      direction={"row"}
      spacing={1}
      sx={{ flexWrap: "wrap", justifyContent: "flex-end" }}
    >
      {actions.map((action) => (
        <Button
          key={action.key}
          variant={"outlined"}
          size={"small"}
          color={action.color ?? "primary"}
          aria-label={action.ariaLabel}
          disabled={action.disabled}
          href={action.href}
          onClick={action.onClick}
        >
          {action.label}
        </Button>
      ))}
    </Stack>
  );
}
