import {
  Box,
  Button,
  FormControl,
  FormControlLabel,
  FormLabel,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { useMemo, useState } from "react";
import type { PlaysetContentFilter } from "api-calls/playsets/_getRef";
import {
  parseFilter,
  presetsFor,
  type ContentFilterPreset,
} from "functions/contentFilter";
import { includedExpansions, includedRulesets } from "data/rulesets";

export interface PlaysetContentFiltersProps {
  contentFilter: PlaysetContentFilter;
  onSave: (contentFilter: PlaysetContentFilter) => void;
}

/** Every built-in preset, asked of every built-in ruleset and expansion through presetsFor (#361). */
function allBuiltInPresets(): ContentFilterPreset[] {
  const configs = [
    ...Object.values(includedRulesets),
    ...Object.values(includedExpansions).flatMap((group) =>
      Object.values(group),
    ),
  ];
  const byId = new Map<string, ContentFilterPreset>();
  for (const config of configs) {
    for (const preset of presetsFor(config.id)) {
      if (!byId.has(preset.id)) {
        byId.set(preset.id, preset);
      }
    }
  }
  return [...byId.values()];
}

/** The name a preset's ruleset goes by, for its group heading. */
function rulesetNames(): Map<string, string> {
  const names = new Map<string, string>();
  for (const config of Object.values(includedRulesets)) {
    names.set(config.id, config.name);
  }
  for (const group of Object.values(includedExpansions)) {
    for (const config of Object.values(group)) {
      names.set(config.id, config.name);
    }
  }
  return names;
}

/**
 * The playset page's Content filters section (#375): the creator
 * alone sees it (the content area only renders this for them) and
 * picks at most one built-in preset -- every built-in preset,
 * grouped by the ruleset it belongs to -- and/or writes their own
 * rule lines. Malformed lines are flagged with their line numbers as
 * they are typed, before saving; saved malformed lines are reported
 * and ignored when the filter applies (decision #396). Saving stores
 * the filter on the playset row; starting a campaign copies it onto
 * the campaign (#488).
 */
export function PlaysetContentFilters(props: PlaysetContentFiltersProps) {
  const { contentFilter, onSave } = props;
  const [presetId, setPresetId] = useState(contentFilter.presetId ?? "");
  const [rulesText, setRulesText] = useState(
    (contentFilter.lines ?? []).join("\n"),
  );

  const presetGroups = useMemo(() => {
    const groups = new Map<string, ContentFilterPreset[]>();
    for (const preset of allBuiltInPresets()) {
      const group = groups.get(preset.rulesetId) ?? [];
      group.push(preset);
      groups.set(preset.rulesetId, group);
    }
    return [...groups.entries()];
  }, []);
  const names = useMemo(rulesetNames, []);

  const errors = parseFilter(rulesText).errors;

  const handleSave = () => {
    const lines =
      rulesText === "" ? [] : rulesText.split(/\r\n|\r|\n/);
    onSave({
      ...(presetId ? { presetId } : {}),
      ...(lines.length > 0 ? { lines } : {}),
    });
  };

  return (
    <Box>
      <Typography variant={"h6"} component={"h2"}>
        Content filters
      </Typography>
      <Stack spacing={2} sx={{ mt: 1 }}>
        <Typography variant={"body2"} color={"text.secondary"}>
          Pick a preset, write your own rule lines, or both. One rule
          per line, like !asset:** [starforged.supernatural=true].
        </Typography>
        <FormControl>
          <FormLabel id={"playset-content-filter-preset-label"}>
            Preset
          </FormLabel>
          <RadioGroup
            aria-labelledby={"playset-content-filter-preset-label"}
            value={presetId}
            onChange={(event) => setPresetId(event.target.value)}
          >
            <FormControlLabel
              value={""}
              control={<Radio />}
              label={"No preset"}
            />
            {presetGroups.map(([rulesetId, presets]) => (
              <Box key={rulesetId}>
                <Typography variant={"subtitle2"}>
                  {names.get(rulesetId) ?? rulesetId}
                </Typography>
                {presets.map((preset) => (
                  <FormControlLabel
                    key={preset.id}
                    value={preset.id}
                    control={<Radio />}
                    label={preset.name}
                  />
                ))}
              </Box>
            ))}
          </RadioGroup>
        </FormControl>
        <TextField
          label={"Content filter rules"}
          value={rulesText}
          onChange={(event) => setRulesText(event.target.value)}
          error={errors.length > 0}
          size={"small"}
          fullWidth
          multiline
          minRows={3}
        />
        {errors.map((error) => (
          <Typography
            key={`${error.line}-${error.text}`}
            variant={"body2"}
            color={"error"}
            role={"alert"}
          >
            {`Line ${error.line}: ${error.reason}`}
          </Typography>
        ))}
        <Box>
          <Button
            variant={"contained"}
            onClick={handleSave}
          >
            {"Save content filters"}
          </Button>
        </Box>
      </Stack>
    </Box>
  );
}
