import { Box, Divider, Typography } from "@mui/material";
import { D6Icon } from "assets/D6Icon";
import { D10Icon } from "assets/D10Icon";
import {
  settingFor,
  type RulesetSettingsSource,
} from "config/rulesetSettings";
import { formatActionTotal } from "./formatActionTotal";

export interface RollValuesProps {
  d10Results?: number[] | number;
  d6Result?: {
    action: number;
    modifier?: number;
    adds?: number;
    rollTotal: number;
  };
  fixedResult?: {
    title: string;
    value: string | number;
  };
  crossOutD6?: boolean;
  crossOutD6Value?: boolean;
  // The ruleset whose `actionTotalCap` caps the displayed total.
  // `RollDisplay` passes the store's current ruleset; absent, the shipped
  // games' default cap applies.
  ruleset?: RulesetSettingsSource;
  isExpanded: boolean;
}
export function RollValues(props: RollValuesProps) {
  const {
    d10Results,
    d6Result,
    crossOutD6,
    crossOutD6Value,
    fixedResult,
    ruleset,
    isExpanded,
  } = props;

  if (!isExpanded) {
    return null;
  }

  // The displayed total is capped at the passed ruleset's `actionTotalCap`
  // setting (10 for the shipped games) -- the current ruleset's cap, the one
  // `scoreStatRoll` scores with -- read here from the prop `RollDisplay`
  // passes from the store, so the card re-renders with a new cap when the
  // store's ruleset changes.
  const actionTotalCap = settingFor(ruleset, "actionTotalCap");

  return (
    <>
      <Box>
        {d6Result && (
          <Box
            display={"flex"}
            alignItems={"center"}
            justifyContent={"space-between"}
            position={"relative"}
          >
            {crossOutD6 && (
              <Box
                position={"absolute"}
                height={"1px"}
                width={"100%"}
                bgcolor={(theme) => theme.palette.grey[400]}
                top={"50%"}
              />
            )}
            <D6Icon />
            <Typography ml={1} color={(theme) => theme.palette.grey[200]}>
              <Box
                component={"span"}
                sx={[
                  d6Result.action === 1
                    ? {
                        borderRadius: 1,
                        borderColor: "primary.light",
                        borderWidth: 1,
                        borderStyle: "solid",
                        px: 0.5,
                      }
                    : {},
                  crossOutD6Value
                    ? {
                        textDecoration: "line-through",
                      }
                    : {},
                ]}
              >
                {d6Result.action}
              </Box>
              {crossOutD6Value ? " (0)" : ""}
              {d6Result.modifier ? ` + ${d6Result.modifier}` : ""}

              {d6Result.adds ? ` + ${d6Result.adds}` : ""}
              {d6Result.modifier || d6Result.adds
                ? ` = ${formatActionTotal(
                    d6Result.rollTotal,
                    actionTotalCap
                  )}`
                : ""}
            </Typography>
          </Box>
        )}
        {fixedResult && (
          <Box
            display={"flex"}
            alignItems={"center"}
            justifyContent={"space-between"}
          >
            <Typography color={(theme) => theme.palette.grey[200]}>
              {fixedResult.title}: {fixedResult.value}
            </Typography>
          </Box>
        )}
        {d10Results && (
          <Box
            display={"flex"}
            alignItems={"center"}
            justifyContent={"space-between"}
          >
            <D10Icon />
            <Typography ml={1} color={(theme) => theme.palette.grey[200]}>
              {Array.isArray(d10Results) ? d10Results.join(", ") : d10Results}
            </Typography>
          </Box>
        )}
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
    </>
  );
}
