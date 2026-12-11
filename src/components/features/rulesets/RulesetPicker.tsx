import { MenuItem, SxProps, TextField, Theme } from "@mui/material";
import type { ReactNode } from "react";
import type { RulesetCatalogueEntry } from "data/rulesetCatalogue";

export interface RulesetPickerProps {
  rulesetId: string;
  rulesets: RulesetCatalogueEntry[];
  onChange: (rulesetId: string) => void;
  disabled?: boolean;
  /** The heading shown above the select, in the caller's own style. */
  heading?: ReactNode;
  sx?: SxProps<Theme>;
}

/**
 * Pick a ruleset from the catalogue: the one picker the create-campaign
 * dialog and a lone character's creation page (#302) share, so the
 * choices and their names agree wherever a ruleset is picked. Callers
 * supply their own heading (a section heading on a page, a subtitle in
 * a dialog) so each surface keeps its layout.
 */
export function RulesetPicker(props: RulesetPickerProps) {
  const { rulesetId, rulesets, onChange, disabled, heading, sx } = props;

  return (
    <>
      {heading}
      <TextField
        select
        label={"Ruleset"}
        value={rulesetId}
        onChange={(evt) => onChange(evt.target.value)}
        disabled={disabled}
        sx={sx}
        fullWidth
      >
        {rulesets.map((ruleset) => (
          <MenuItem key={ruleset.id} value={ruleset.id}>
            {ruleset.name}
          </MenuItem>
        ))}
      </TextField>
    </>
  );
}
