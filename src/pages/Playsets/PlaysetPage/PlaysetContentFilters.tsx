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
import ExpandLessIcon from "@mui/icons-material/ExpandLess";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { useMemo, useState } from "react";
import type { PlaysetContentFilter } from "api-calls/playsets/_getRef";
import {
  builtInPresetCatalogue,
  parseFilter,
  presetsFor,
} from "functions/contentFilter";
import { useRulesetCatalogue } from "hooks/useRulesetCatalogue";

export interface PlaysetContentFiltersProps {
  contentFilter: PlaysetContentFilter;
  /** The adventure's suggested ruleset (#742), from its row. */
  suggestedRulesetId?: string | null;
  onSave: (contentFilter: PlaysetContentFilter) => void;
}

/** What the Advanced rule lines do, in words (#747): each example a
 * rule line and the effect it has, spelled out for a reader who has
 * never seen the syntax. */
const RULE_EXAMPLES: Array<{ rule: string; effect: string }> = [
  {
    rule: "!asset:** [starforged.supernatural=true]",
    effect: "hides every supernatural asset",
  },
  {
    rule: "!oracle_rollable:** [_core.technological=true]",
    effect: "hides every technological oracle table",
  },
  {
    rule: "!asset:starforged/**",
    effect: "hides every Starforged asset",
  },
];

/**
 * The playset page's Content filters section (#375, reworked #747):
 * the creator alone sees it (the content area only renders this for
 * them). It opens with what filters do in plain words, then the
 * presets that fit the adventure's suggested ruleset (#742) — only
 * the presets that ruleset offers when one is set (presetsFor: a
 * known family package offers its expansions' presets too, the
 * Sundered Isles one for Starforged),
 * every preset grouped by ruleset when none is, and a plain sentence
 * when the suggested ruleset has none. The raw rule lines sit in a
 * collapsed Advanced section with examples in words; a saved bad
 * line opens it so its number and reason show. Saving stores the
 * filter on the playset row; starting a campaign copies it onto the
 * campaign (#488). Save stays outlined, so Start campaign remains
 * the page's one filled button (#734).
 */
export function PlaysetContentFilters(props: PlaysetContentFiltersProps) {
  const { onSave } = props;
  const contentFilter = props.contentFilter ?? {};
  const suggestedRulesetId = props.suggestedRulesetId ?? null;
  const [presetId, setPresetId] = useState(contentFilter.presetId ?? "");
  const [rulesText, setRulesText] = useState(
    (contentFilter.lines ?? []).join("\n")
  );
  // A saved bad line opens Advanced, so its number and reason show
  // instead of hiding behind the collapse.
  const [advancedOpen, setAdvancedOpen] = useState(
    () => parseFilter((contentFilter.lines ?? []).join("\n")).errors.length > 0
  );

  const { groups: presetGroups, names } = useMemo(
    builtInPresetCatalogue,
    []
  );
  // The suggested ruleset's display name for the no-presets sentence:
  // the catalogue's name when it lists the ruleset (a user ruleset's
  // id alone would say nothing), else a built-in's name. While the
  // catalogue has not settled (or failed), the sentence speaks of
  // "this ruleset" rather than a raw id, as the suggested-ruleset
  // line shows nothing until its catalogue settles (#742).
  const { entries } = useRulesetCatalogue({ hasRowOnly: true });
  const suggestedName = suggestedRulesetId
    ? (entries?.find((entry) => entry.id === suggestedRulesetId)?.name ??
      names.get(suggestedRulesetId) ??
      null)
    : null;

  const fittingPresetIds = useMemo(() => {
    if (!suggestedRulesetId) {
      return null;
    }
    return new Set(presetsFor(suggestedRulesetId).map((preset) => preset.id));
  }, [suggestedRulesetId]);

  const shownGroups = useMemo(() => {
    if (!fittingPresetIds) {
      return presetGroups;
    }
    return presetGroups
      .map(
        ([rulesetId, presets]) =>
          [
            rulesetId,
            presets.filter((preset) => fittingPresetIds.has(preset.id)),
          ] as const
      )
      .filter(([, presets]) => presets.length > 0);
  }, [fittingPresetIds, presetGroups]);

  // A saved preset the suggestion no longer offers is not shown and
  // not re-saved: the pick reads as no preset under the new ruleset.
  const effectivePresetId =
    fittingPresetIds && presetId && !fittingPresetIds.has(presetId)
      ? ""
      : presetId;

  const suggestedHasNoPresets =
    suggestedRulesetId !== null && shownGroups.length === 0;

  const errors = parseFilter(rulesText).errors;

  const handleSave = () => {
    // Trailing blank lines carry no rules (a final newline must not
    // store an empty line); interior blanks stay, so saved line
    // numbers match the editor's.
    const lines =
      rulesText === "" ? [] : rulesText.split(/\r\n|\r|\n/);
    while (lines.length > 0 && lines[lines.length - 1].trim() === "") {
      lines.pop();
    }
    onSave({
      ...(effectivePresetId ? { presetId: effectivePresetId } : {}),
      ...(lines.length > 0 ? { lines } : {}),
    });
  };

  return (
    <Box sx={{ minWidth: 0 }}>
      <Typography variant={"h6"} component={"h2"}>
        Content filters
      </Typography>
      <Stack spacing={2} sx={{ mt: 1 }}>
        <Typography variant={"body2"} color={"text.secondary"}>
          {
            "Content filters hide moves, oracle tables and assets from campaigns started from this adventure, such as supernatural assets in a grounded game. They only change what can be picked: nobody loses anything they already have."
          }
        </Typography>
        {suggestedHasNoPresets && (
          <Typography variant={"body2"}>
            {suggestedName
              ? `${suggestedName} has no presets. You can write your own rules under Advanced.`
              : "This ruleset has no presets. You can write your own rules under Advanced."}
          </Typography>
        )}
        <FormControl>
          <FormLabel id={"playset-content-filter-preset-label"}>
            Preset
          </FormLabel>
          <RadioGroup
            aria-labelledby={"playset-content-filter-preset-label"}
            value={effectivePresetId}
            onChange={(event) => setPresetId(event.target.value)}
          >
            <FormControlLabel
              value={""}
              control={<Radio />}
              label={"No preset"}
              sx={{ minHeight: 44, m: 0 }}
            />
            {shownGroups.map(([rulesetId, presets]) => (
              <Box key={rulesetId} sx={{ minWidth: 0 }}>
                <Typography variant={"subtitle2"}>
                  {names.get(rulesetId) ?? rulesetId}
                </Typography>
                {presets.map((preset) => (
                  <FormControlLabel
                    key={preset.id}
                    value={preset.id}
                    control={<Radio />}
                    label={preset.name}
                    sx={{ minHeight: 44, m: 0 }}
                  />
                ))}
              </Box>
            ))}
          </RadioGroup>
        </FormControl>
        <Box sx={{ minWidth: 0 }}>
          <Button
            variant={"text"}
            aria-expanded={advancedOpen}
            aria-controls={
              advancedOpen ? "playset-content-filter-advanced" : undefined
            }
            endIcon={
              advancedOpen ? <ExpandLessIcon /> : <ExpandMoreIcon />
            }
            onClick={() => setAdvancedOpen((open) => !open)}
            sx={{ textTransform: "none" }}
          >
            {"Advanced"}
          </Button>
          {advancedOpen && (
            <Stack
              spacing={2}
              id={"playset-content-filter-advanced"}
              sx={{ mt: 1, minWidth: 0 }}
            >
              <Stack spacing={1}>
                {RULE_EXAMPLES.map((example) => (
                  <Typography
                    key={example.rule}
                    variant={"body2"}
                    color={"text.secondary"}
                    sx={{ overflowWrap: "anywhere" }}
                  >
                    <code>{example.rule}</code>
                    {" " + example.effect + "."}
                  </Typography>
                ))}
              </Stack>
              <TextField
                label={"Content filter rules"}
                value={rulesText}
                onChange={(event) => setRulesText(event.target.value)}
                error={errors.length > 0}
                size={"small"}
                fullWidth
                multiline
                minRows={3}
                sx={{ minWidth: 0 }}
              />
              {errors.map((error) => (
                <Typography
                  key={`${error.line}-${error.text}`}
                  variant={"body2"}
                  color={"error"}
                  role={"alert"}
                  sx={{ overflowWrap: "anywhere" }}
                >
                  {`Line ${error.line}: ${error.reason}`}
                </Typography>
              ))}
            </Stack>
          )}
        </Box>
        <Box>
          <Button
            variant={"outlined"}
            onClick={handleSave}
          >
            {"Save content filters"}
          </Button>
        </Box>
      </Stack>
    </Box>
  );
}
