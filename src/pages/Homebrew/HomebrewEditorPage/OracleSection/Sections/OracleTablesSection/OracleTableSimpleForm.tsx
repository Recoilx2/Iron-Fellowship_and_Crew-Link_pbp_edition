import {
  Checkbox,
  FormControl,
  FormControlLabel,
  MenuItem,
  Stack,
  TextField,
} from "@mui/material";
import { FormFrame } from "components/shared/FormFrame";
import { MarkdownEditor } from "components/shared/RichTextEditor/MarkdownEditor";
import { useState, type ReactNode } from "react";
import { Controller, SubmitHandler, useForm } from "react-hook-form";
import { OracleTableRollableAutocomplete } from "../../OracleTableRollableAutocomplete";
import { OracleTable } from "./OracleTable";
import type {
  OracleTableFormChoices,
  OracleTableFormDraft,
} from "./OracleTableFormTypes";

export type Form = OracleTableFormDraft;

export interface OracleTableSimpleFormProps {
  /** Whether the shared form frame is open. Defaults to open. */
  open?: boolean;
  /** The frame's title; defaults to "Edit <name>" or "Create Table". */
  title?: string;
  /** Shown first in the form, above every field (a ruleset's usage notice). */
  notice?: ReactNode;
  /** The table being edited, or undefined to add a new one. */
  draft?: OracleTableFormDraft;
  /** The choices the pickers offer. */
  choices: OracleTableFormChoices;
  /** Resolves when the table is stored, rejects with a refusal the form shows. */
  onSave: (draft: OracleTableFormDraft) => Promise<void>;
  onClose: () => void;
}

/**
 * The storage-free oracle table form (#718, restyled #738 like the move
 * form #737): a ruleset creator and the homebrew editor fill in the same
 * fields, inside the shared form frame (#757) -- a centred dialog on
 * desktop, full screen on a phone, with Cancel and Save in a bar that
 * stays in view. Fields sit 20 px apart with sentence-case labels. When
 * the host gives oracle collections, adding shows a collection picker
 * (editing never moves a table between collections). A refusal shows
 * above the bar in its own words, and the form stays open with what was
 * typed.
 */
export function OracleTableSimpleForm(props: OracleTableSimpleFormProps) {
  const { open = true, title, notice, draft, choices, onSave, onClose } = props;

  const [loading, setLoading] = useState(false);
  const [refusal, setRefusal] = useState<string>();

  const adding = !draft;
  const collections =
    adding && choices.collections && choices.collections.length > 0
      ? choices.collections
      : undefined;
  const showDice = choices.dice ?? draft?.dice !== undefined;

  const {
    register,
    handleSubmit,
    formState: { errors, touchedFields, disabled },
    control,
    watch,
  } = useForm<Form>({
    disabled: loading,
    defaultValues: draft
      ? { dice: "1d100", ...draft }
      : {
          dice: "1d100",
          oracleCollectionId: choices.collections?.[0]?.id,
          showDetails: false,
          columnValues: [],
        },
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
    <form onSubmit={handleSubmit(onSubmit)}>
      <FormFrame
        title={title ?? (draft ? `Edit ${draft.name}` : "Create Table")}
        open={open}
        onSave={() => void handleSubmit(onSubmit)()}
        onCancel={onClose}
        busy={loading}
        error={refusal}
      >
        <Stack spacing={2.5}>
          {notice}
          {collections ? (
            <Controller
              name="oracleCollectionId"
              control={control}
              rules={{ required: "Pick an oracle collection." }}
              render={({ field }) => (
                <TextField
                  select
                  fullWidth
                  label={"Oracle collection"}
                  value={field.value ?? ""}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  disabled={disabled}
                  error={!!errors.oracleCollectionId}
                  helperText={
                    errors.oracleCollectionId
                      ? errors.oracleCollectionId.message
                      : "The oracle collection this table joins."
                  }
                >
                  {collections.map((collection) => (
                    <MenuItem key={collection.id} value={collection.id}>
                      {collection.label}
                    </MenuItem>
                  ))}
                </TextField>
              )}
            />
          ) : null}
          <TextField
            disabled={disabled}
            label={"Name"}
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
          {showDice ? (
            <TextField
              disabled={disabled}
              label={"Dice"}
              fullWidth
              error={touchedFields.dice && !!errors.dice}
              helperText={
                touchedFields.dice && errors.dice
                  ? errors.dice.message
                  : "The die this table rolls on, like 1d100."
              }
              inputProps={{
                defaultValue: "",
                ...register("dice", {
                  validate: (value) =>
                    !value || /^1d\d+$/.test(value.trim())
                      ? true
                      : "Dice must look like 1d100.",
                }),
              }}
            />
          ) : null}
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
                label={"Replaces table"}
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
              sx={{ minHeight: 44, mr: 0 }}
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
              label={"Add a details column"}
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
        </Stack>
      </FormFrame>
    </form>
  );
}
