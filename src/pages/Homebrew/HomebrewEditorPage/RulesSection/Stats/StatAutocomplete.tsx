import { Autocomplete, TextField, capitalize } from "@mui/material";
import { Datasworn } from "@datasworn-community/core";
import { useStore } from "stores/store";

export interface StatAutocompleteProps {
  label?: string;
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  onBlur: () => void;
  /** When given, these are the options; otherwise the store's loaded rules are used. */
  options?: Datasworn.Rules["stats"];
}

export function StatAutocomplete(props: StatAutocompleteProps) {
  const { label, value, onChange, disabled, onBlur, options } = props;

  const storeStats = useStore((store) => store.rules.stats);
  const stats = options ?? storeStats;

  return (
    <Autocomplete
      multiple={true}
      options={Object.keys(stats)}
      getOptionLabel={(statKey) => capitalize(stats[statKey]?.label ?? statKey)}
      renderInput={(params) => (
        <TextField {...params} label={label ?? "Stats"} />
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
