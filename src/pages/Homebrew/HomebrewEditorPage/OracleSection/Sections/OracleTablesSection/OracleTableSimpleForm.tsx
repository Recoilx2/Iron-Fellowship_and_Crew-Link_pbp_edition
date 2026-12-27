import {
  Button,
  Checkbox,
  DialogActions,
  DialogContent,
  FormControl,
  FormControlLabel,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { MarkdownEditor } from "components/shared/RichTextEditor/MarkdownEditor";
import { useState } from "react";
import { Controller, SubmitHandler, useForm } from "react-hook-form";
import { OracleTableRollableAutocomplete } from "../../OracleTableRollableAutocomplete";
import { OracleTable } from "./OracleTable";
import type {
  OracleTableFormChoices,
  OracleTableFormDraft,
} from "./OracleTableFormTypes";
import { DialogTitleWithCloseButton } from "components/shared/DialogTitleWithCloseButton";

export type Form = OracleTableFormDraft;

export interface OracleTableSimpleFormProps {
  /** The table being edited, or undefined to add a new one. */
  draft?: OracleTableFormDraft;
  /** The choices the pickers offer. */
  choices: OracleTableFormChoices;
  /** Resolves when the table is stored, rejects with a refusal the form shows. */
  onSave: (draft: OracleTableFormDraft) => Promise<void>;
  onClose: () => void;
}

export function OracleTableSimpleForm(props: OracleTableSimpleFormProps) {
  const { draft, choices, onSave, onClose } = props;

  const [loading, setLoading] = useState(false);
  const [refusal, setRefusal] = useState<string>();

  const {
    register,
    handleSubmit,
    formState: { errors, touchedFields, disabled },
    control,
    watch,
  } = useForm<Form>({
    disabled: loading,
    values: draft,
  });

  const onSubmit: SubmitHandler<Form> = async (values) => {
    setLoading(true);
    setRefusal(undefined);
    try {
      await onSave(values);
      onClose();
    } catch (e) {
      setRefusal(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <DialogTitleWithCloseButton onClose={onClose}>
        {draft ? `Edit ${draft.name}` : "Create Table"}
      </DialogTitleWithCloseButton>
      <form onSubmit={handleSubmit(onSubmit)}>
        <DialogContent>
          <Stack spacing={2}>
            <TextField
              disabled={disabled}
              label={"Oracle Name"}
              fullWidth
              error={touchedFields.name && !!errors.name}
              helperText={
                touchedFields.name && errors.name
                  ? errors.name.message
                  : undefined
              }
              inputProps={{
                defaultValue: "",
                ...register("name", {
                  required: "This field is required.",
                }),
              }}
            />
            <Controller
              name="description"
              control={control}
              render={({ field }) => (
                <MarkdownEditor
                  label={"Description"}
                  content={field.value ?? ""}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                />
              )}
            />
            <Controller
              name={"replacesId"}
              control={control}
              render={({ field }) => (
                <OracleTableRollableAutocomplete
                  label={"Replaces Table"}
                  value={field.value}
                  onChange={(ids) => field.onChange(ids ?? null)}
                  onBlur={field.onBlur}
                  helperText={"Replaces an existing oracle table with this one"}
                  showOriginalNames
                  options={choices.tables}
                />
              )}
            />
            <FormControl
              error={touchedFields.showDetails && !!errors.showDetails}
            >
              <FormControlLabel
                disabled={disabled}
                control={
                  <Controller
                    name="showDetails"
                    control={control}
                    defaultValue={false}
                    render={({ field }) => (
                      <Checkbox
                        {...field}
                        defaultChecked={field.value ?? false}
                      />
                    )}
                  />
                }
                label={"Add a details column?"}
              />
            </FormControl>
            <OracleTable
              control={control}
              disabled={disabled}
              touchedFields={touchedFields}
              errors={errors}
              register={register}
              watch={watch}
            />
            {refusal && (
              <Typography role="alert" color="error" variant="body2">
                {refusal}
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button color={"inherit"} type={"reset"} onClick={onClose}>
            Cancel
          </Button>
          <Button variant={"contained"} type={"submit"} disabled={loading}>
            Save
          </Button>
        </DialogActions>
      </form>
    </>
  );
}
