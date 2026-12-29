import { Alert, Box, MenuItem, TextField, Typography } from "@mui/material";
import { useRulesetCatalogue } from "hooks/useRulesetCatalogue";

export interface PlaysetSuggestedRulesetProps {
  suggestedRulesetId: string | null;
  isCreator: boolean;
  onSave?: (suggestedRulesetId: string | null) => void;
}

/**
 * The adventure page's Suggested ruleset field (#742), the first
 * thing in the Rules and filters section. The creator picks from
 * "None" and every ruleset the catalogue offers campaigns (entries
 * with a rulesets-table row, as the campaign pickers list them),
 * saving on change. Everyone else reads a single line naming the
 * suggestion, or nothing when no ruleset is suggested. The
 * suggestion is a default for new campaigns, never binding.
 */
export function PlaysetSuggestedRuleset(props: PlaysetSuggestedRulesetProps) {
  const suggestedRulesetId = props.suggestedRulesetId ?? null;
  const { entries, loadFailed } = useRulesetCatalogue({
    hasRowOnly: true,
  });

  if (!props.isCreator) {
    if (!suggestedRulesetId) {
      return null;
    }
    // While the catalogue loads, show nothing yet rather than the
    // raw id; once it has settled, an id it does not list (a failed
    // read, a ruleset file since removed) still names the suggestion
    // by its id.
    if (entries === null) {
      return null;
    }
    const suggestedName =
      entries.find((entry) => entry.id === suggestedRulesetId)?.name ??
      suggestedRulesetId;
    return (
      <Typography>
        {`Suggested ruleset: ${suggestedName}`}
      </Typography>
    );
  }

  const options = entries ?? [];
  const suggestedIsListed = options.some(
    (entry) => entry.id === suggestedRulesetId
  );

  // MUI renders an empty-string select value as blank, so "None"
  // rides on a sentinel no ruleset id uses and maps back to null.
  const NONE_VALUE = "__no_suggested_ruleset__";

  return (
    <Box>
      <TextField
        select
        label={"Suggested ruleset"}
        value={suggestedRulesetId ?? NONE_VALUE}
        onChange={(event) =>
          props.onSave?.(
            event.target.value === NONE_VALUE ? null : event.target.value
          )
        }
        disabled={entries === null}
        fullWidth
        sx={{
          "& .MuiOutlinedInput-root": { minHeight: 44 },
        }}
      >
        <MenuItem value={NONE_VALUE}>None</MenuItem>
        {options.map((ruleset) => (
          <MenuItem key={ruleset.id} value={ruleset.id}>
            {ruleset.name}
          </MenuItem>
        ))}
        {suggestedRulesetId && !suggestedIsListed && (
          <MenuItem value={suggestedRulesetId}>
            {suggestedRulesetId}
          </MenuItem>
        )}
      </TextField>
      <Typography variant={"body2"} color={"text.secondary"} sx={{ mt: 1 }}>
        {
          "New campaigns from this adventure start on this ruleset. Players can still pick another."
        }
      </Typography>
      {loadFailed && (
        <Alert severity={"error"} sx={{ mt: 1 }}>
          Error loading your rulesets.
        </Alert>
      )}
    </Box>
  );
}
