import { Box, Typography } from "@mui/material";
import { useId, useMemo } from "react";
import { rulesetSourceFromRules } from "config/rulesetSettings";
import { describeRulesetSettings } from "functions/rulesetSettingsInWords";
import { useStore } from "stores/store";
import { RulesetPanel } from "./RulesetPanel";

/**
 * The Settings panel (#726): each registered setting of the loaded
 * ruleset by its label and its value in words, never as JSON. A stored
 * setting the app does not know follows as its name and "custom value".
 */
export function RulesetSettingsPanel() {
  const headingId = useId();
  const loadedRulesetId = useStore((store) => store.rules.loadedRulesetId);
  const baseRuleset = useStore((store) => store.rules.baseRuleset);
  const rulesetSettings = useStore((store) => store.rules.rulesetSettings);

  const sentences = useMemo(
    () =>
      describeRulesetSettings(
        rulesetSourceFromRules({ loadedRulesetId, baseRuleset, rulesetSettings })
      ),
    [loadedRulesetId, baseRuleset, rulesetSettings]
  );

  return (
    <RulesetPanel heading={"Settings"} headingId={headingId}>
      <Box
        component={"ul"}
        aria-labelledby={headingId}
        sx={{ listStyle: "none", m: 0, px: 2, py: 1 }}
      >
        {sentences.map((sentence) => (
          <Box component={"li"} key={sentence.name} sx={{ py: 0.75 }}>
            <Typography component={"span"}>
              <Box component={"span"} sx={{ fontWeight: 500 }}>
                {sentence.label}:
              </Box>{" "}
              {sentence.text}
            </Typography>
          </Box>
        ))}
      </Box>
    </RulesetPanel>
  );
}
