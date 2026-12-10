import { MenuItem, TextField } from "@mui/material";
import { SectionHeading } from "components/shared/SectionHeading";
import type { RulesetCatalogueEntry } from "data/rulesetCatalogue";

export interface RulesetPickerProps {
  rulesetId: string;
  rulesets: RulesetCatalogueEntry[];
  onChange: (rulesetId: string) => void;
  disabled?: boolean;
}

/**
 * The ruleset a lone character will play by (#302): the same catalogue
 * picker the create-campaign dialog offers, so the choices and their
 * names agree wherever a ruleset is picked.
 */
export function RulesetPicker(props: RulesetPickerProps) {
  const { rulesetId, rulesets, onChange, disabled } = props;

  return (
    <>
      <SectionHeading breakContainer label={"Ruleset"} />
      <TextField
        select
        label={"Ruleset"}
        value={rulesetId}
        onChange={(evt) => onChange(evt.target.value)}
        disabled={disabled}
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
