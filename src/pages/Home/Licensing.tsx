import { Box, Typography } from "@mui/material";

/**
 * One stack serves both shipped rulesets, so the context-free home page
 * carries both attributions (their licences require it).
 */
const license = (
  <>
    This work is based on{" "}
    <a href={"https://www.ironswornrpg.com"}>Ironsworn</a>, created by Shawn
    Tomkin, and licensed for our use under the{" "}
    <a href={"https://creativecommons.org/licenses/by-nc-sa/4.0/"}>
      Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International
      license.
    </a>{" "}
    This work is based on{" "}
    <a href={"https://www.ironswornrpg.com"}>Ironsworn: Starforged</a>, created
    by Shawn Tomkin, and licensed for our use under the{" "}
    <a href={"https://creativecommons.org/licenses/by-nc-sa/4.0/"}>
      Creative Commons Attribution-NonCommercial-ShareAlike 4.0 International
      license.
    </a>
  </>
);

export function Licensing() {
  return (
    <Box
      display={"flex"}
      alignItems={"center"}
      flexDirection={"column"}
      mb={2}
      component={"section"}
    >
      <Typography
        textAlign={"center"}
        variant={"h5"}
        component={"h2"}
        fontFamily={(theme) => theme.fontFamilyTitle}
        mt={8}
      >
        Licensing
      </Typography>
      <Typography
        maxWidth={"50ch"}
        color={"textSecondary"}
        textAlign={"center"}
      >
        {license}
      </Typography>
    </Box>
  );
}
