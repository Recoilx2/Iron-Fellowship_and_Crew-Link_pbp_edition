import { Box, Divider, Typography } from "@mui/material";
import { StatRoll } from "types/DieRolls.type";
import { D6Icon } from "assets/D6Icon";
import { D10Icon } from "assets/D10Icon";
import { getRollResultLabel } from "components/features/charactersAndCampaigns/RollDisplay";
import { formatActionTotal } from "components/features/charactersAndCampaigns/RollDisplay/formatActionTotal";
import { rulesetSourceFromRules } from "config/rulesetSettings";
import { cappedActionTotal } from "functions/cappedActionTotal";
import { useStore } from "stores/store";

export interface StatRollCardProps {
  roll: StatRoll;
}

export function StatRollCard(props: StatRollCardProps) {
  const { roll } = props;

  // The displayed total is capped at the loaded ruleset's `actionTotalCap`
  // setting -- the character's own ruleset the card page loads, as on the
  // sheet's roll card (`RollValues`); no loaded ruleset reads the shipped
  // default cap. A momentum-cancelled action die counts as 0, as scored.
  const rules = useStore((store) => store.rules);
  const ruleset = rules.baseRuleset
    ? rulesetSourceFromRules(rules)
    : undefined;
  const { rawTotal: rollTotal, actionTotalCap } = cappedActionTotal(
    roll,
    ruleset,
  );
  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
      }}
    >
      <Typography variant={"h4"} fontFamily={(theme) => theme.fontFamilyTitle}>
        {roll.rollLabel}
      </Typography>
      <Box display={"flex"} flexDirection={"row"} alignItems={"center"}>
        <Box>
          <Box
            display={"flex"}
            alignItems={"center"}
            justifyContent={"space-between"}
          >
            <D6Icon sx={{ width: 40, height: 40 }} />
            <Typography
              ml={3}
              variant={"h4"}
              whiteSpace={"nowrap"}
              color={(theme) => theme.palette.grey[200]}
            >
              {formatActionTotal(rollTotal, actionTotalCap)}
            </Typography>
          </Box>
          <Box
            display={"flex"}
            alignItems={"center"}
            justifyContent={"space-between"}
          >
            <D10Icon sx={{ width: 40, height: 40 }} />
            <Typography
              ml={3}
              variant={"h4"}
              whiteSpace={"nowrap"}
              color={(theme) => theme.palette.grey[200]}
            >
              {roll.challenge1}, {roll.challenge2}
            </Typography>
          </Box>
        </Box>

        <Divider
          orientation={"vertical"}
          sx={(theme) => ({
            alignSelf: "stretch",
            borderColor: theme.palette.grey[400],
            height: "auto",
            mx: 2,
          })}
        />

        <Box
          display={"flex"}
          flexDirection={"column"}
          alignItems={"flex-start"}
          justifyContent={"center"}
        >
          <Typography
            color={"white"}
            variant={"h4"}
            fontFamily={(theme) => theme.fontFamilyTitle}
          >
            {getRollResultLabel(roll.result)}
          </Typography>
          {roll.challenge1 === roll.challenge2 && (
            <Typography
              variant={"h5"}
              whiteSpace={"nowrap"}
              color={(theme) => theme.palette.grey[200]}
              fontFamily={(theme) => theme.fontFamilyTitle}
            >
              Doubles
            </Typography>
          )}
        </Box>
      </Box>
    </Box>
  );
}
