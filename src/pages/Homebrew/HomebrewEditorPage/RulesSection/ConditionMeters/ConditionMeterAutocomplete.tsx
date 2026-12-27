import { Autocomplete, TextField, capitalize } from "@mui/material";
import { Datasworn } from "@datasworn-community/core";
import { useStore } from "stores/store";

export interface ConditionMeterAutocompleteProps {
  label?: string;
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  onBlur: () => void;
  /** When given, these are the options; otherwise the store's loaded rules are used. */
  options?: Datasworn.Rules["condition_meters"];
}

export function ConditionMeterAutocomplete(
  props: ConditionMeterAutocompleteProps,
) {
  const { label, value, onChange, disabled, onBlur, options } = props;

  const storeConditionMeters = useStore((store) => store.rules.conditionMeters);
  const conditionMeters = options ?? storeConditionMeters;

  return (
    <Autocomplete
      multiple={true}
      options={Object.keys(conditionMeters)}
      getOptionLabel={(key) => capitalize(conditionMeters[key]?.label ?? key)}
      renderInput={(params) => (
        <TextField {...params} label={label ?? "Condition Meters"} />
      )}
      value={value}
      onChange={(evt, value) => {
        const ids = Array.isArray(value) ? value : [];
        onChange(ids);
      }}
      onBlur={onBlur}
      disabled={disabled}
    />
  );
}
