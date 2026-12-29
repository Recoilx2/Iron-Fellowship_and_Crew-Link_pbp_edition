import { TextField } from "@mui/material";

/**
 * The model picker for a conversation surface (ticket #313, split out
 * of the GM assistant panel's header): a native select over the models
 * the server offers. A model the server marks as taking images (#382)
 * is labelled "(images)" so the creator can tell which picks can see
 * a ticked image; its value stays the bare model id. The caller owns
 * the list and the choice — saving it beside its own settings is the
 * caller's job.
 */
export function ConversationModelPicker(props: {
  models: ReadonlyArray<{ id: string; supportsImages?: boolean }>;
  value: string;
  onChange: (id: string) => void;
  label?: string;
  /**
   * An extra empty-value option above the models (e.g. "No vision model"
   * on the assistant options screen's vision pick, #411); choosing it
   * calls onChange with "" so the caller can clear the setting.
   */
  noneLabel?: string;
}) {
  const { models, value, onChange, label = "Model", noneLabel } = props;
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
      {noneLabel !== undefined && <option value="">{noneLabel}</option>}
      {models.map((model) => (
        <option key={model.id} value={model.id}>
          {model.supportsImages ? `${model.id} (images)` : model.id}
        </option>
      ))}
    </TextField>
  );
}
