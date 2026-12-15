import { Box, Typography } from "@mui/material";

/**
 * The builder page's ruleset view area (#314): a placeholder in the
 * three-area layout, naming the ruleset being built. A later builder
 * ticket fills it with the ruleset as it stands.
 */
export function BuilderRulesetViewArea(props: { rulesetName: string }) {
  return (
    <Box component={"section"} aria-label={"Ruleset view"} sx={{ flex: "1 1 240px" }}>
      <Typography variant={"h6"} component={"h2"}>
        Ruleset view
      </Typography>
      <Typography variant={"subtitle1"}>{props.rulesetName}</Typography>
      <Typography color={"text.secondary"}>
        The ruleset as it stands will appear here.
      </Typography>
    </Box>
  );
}
