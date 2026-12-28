import { Fab, FabProps } from "@mui/material";

export function FooterFab(props: FabProps) {
  return (
    <Fab
      {...props}
      sx={(theme) => ({
        position: "fixed",
        bottom: theme.spacing(2),
        transition: theme.transitions.create(["bottom", "transform"]),
        right: theme.spacing(2),
      })}
    />
  );
}
