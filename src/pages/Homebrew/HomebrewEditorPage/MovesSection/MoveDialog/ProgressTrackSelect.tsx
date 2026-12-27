import { MenuItem, TextField } from "@mui/material";
import { useStore } from "stores/store";

export interface ProgressTrackSelectProps {
  label?: string;
  value?: string;
  onChange: (value: string | undefined) => void;
  disabled?: boolean;
  onBlur: () => void;
  helperText?: string;
  /** When given, these are the options; otherwise the store's loaded rules are used. */
  options?: string[];
}

export function ProgressTrackSelect(props: ProgressTrackSelectProps) {
  const { label, value, onChange, disabled, onBlur, helperText, options } = props;

  const storeProgressTracks = useStore((store) => store.rules.progressTracks);
  const progressTracks = options ?? storeProgressTracks;

  return (
    <TextField
      select
      value={value ?? ""}
      onChange={(evt) => {
        onChange(evt.target.value);
      }}
      onBlur={onBlur}
      disabled={disabled}
      label={label ?? "Progress Track Category"}
      helperText={helperText}
    >
      {progressTracks.map((track) => (
        <MenuItem key={track} value={track}>
          {track}
        </MenuItem>
      ))}
    </TextField>
  );
}
