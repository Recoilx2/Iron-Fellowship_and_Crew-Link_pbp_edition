import { TextField } from "@mui/material";

/**
 * The model picker for a conversation surface (ticket #313, split out
 * of the GM assistant panel's header): a native select over the models
 * the server offers. The caller owns the list and the choice — saving
 * it beside its own settings is the caller's job.
 */
export function ConversationModelPicker(props: {
  models: ReadonlyArray<{ id: string }>;
  value: string;
  onChange: (id: string) => void;
  label?: string;
}) {
  const { models, value, onChange, label = "Model" } = props;
  return (
    <TextField
      select
      size={"small"}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      SelectProps={{ native: true }}
      inputProps={{ "aria-label": label }}
      sx={{ maxWidth: 200 }}
    >
      {models.map((model) => (
        <option key={model.id} value={model.id}>
          {model.id}
        </option>
      ))}
    </TextField>
  );
}
