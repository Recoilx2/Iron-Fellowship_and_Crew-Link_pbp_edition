import {
  Autocomplete,
  MenuItem,
  Stack,
  TextField,
} from "@mui/material";
import { FormFrame } from "components/shared/FormFrame";
import { MarkdownEditor } from "components/shared/RichTextEditor/MarkdownEditor";
import { convertIdPart } from "functions/dataswornIdEncoder";
import { useState, type ReactNode } from "react";
import { Controller, SubmitHandler, useForm } from "react-hook-form";
import { MoveType } from "api-calls/homebrew/moves/moves/_homebrewMove.type";
import { MoveAutocomplete } from "../MoveAutocomplete";
import { MoveTypeInput } from "./MoveTypeInput";
import { MoveTypeFieldWrapper } from "./MoveTypeFieldWrapper";
import { LegacyTrackAutocomplete } from "../../RulesSection/LegacyTracks/LegacyTrackAutocomplete";
import { ConditionMeterAutocomplete } from "../../RulesSection/ConditionMeters/ConditionMeterAutocomplete";
import { StatAutocomplete } from "../../RulesSection/Stats/StatAutocomplete";
import { ProgressTrackSelect } from "./ProgressTrackSelect";
import type { MoveFormChoices, MoveFormDraft } from "./MoveFormTypes";

export interface MoveDialogFormProps {
  /** Whether the shared form frame is open. Defaults to open. */
  open?: boolean;
  /** The frame's title; defaults to "Edit <label>" or "Create Move". */
  title?: string;
  /** Shown first in the form, above every field (a ruleset's usage notice). */
  notice?: ReactNode;
  /** The move being edited, or undefined to add a new one. */
  draft?: MoveFormDraft;
  /** The choices the pickers offer. */
  choices: MoveFormChoices;
  /** Ids of moves that already exist, for the duplicate-label check. */
  existingMoveIds?: string[];
  /** Resolves when the move is stored, rejects with a refusal the form shows. */
  onSave: (draft: MoveFormDraft) => Promise<void>;
  onCancel: () => void;
}

/**
 * The storage-free move form (#718, restyled #737): a ruleset creator and
 * the homebrew editor fill in the same fields, inside the shared form
 * frame (#757) -- a centred dialog on desktop, full screen on a phone,
 * with Cancel and Save in a bar that stays in view. Fields sit 20 px
 * apart with sentence-case labels. When the host gives move categories,
 * adding shows a category picker (editing never moves a move between
 * categories); when it gives asset controls, an action roll offers them.
 * A refusal shows above the bar in its own words, and the form stays
 * open with what was typed.
 */
export function MoveDialogForm(props: MoveDialogFormProps) {
  const {
    open = true,
    title,
    notice,
    draft,
    choices,
    existingMoveIds,
    onSave,
    onCancel,
  } = props;

  const [loading, setLoading] = useState(false);
  const [refusal, setRefusal] = useState<string>();

  const adding = !draft;
  const moveCategories =
    adding && choices.moveCategories && choices.moveCategories.length > 0
      ? choices.moveCategories
      : undefined;

  const {
    register,
    handleSubmit,
    formState: { errors, touchedFields, disabled },
    control,
  } = useForm<MoveFormDraft>({
    disabled: loading,
    defaultValues: draft ?? {
      moveCategoryId: choices.moveCategories?.[0]?.id,
    },
  });

  const onSubmit: SubmitHandler<MoveFormDraft> = async (values) => {
    setLoading(true);
    setRefusal(undefined);
    try {
      await onSave(values);
      onCancel();
    } catch (e) {
      setRefusal(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)}>
      <FormFrame
        title={title ?? (draft ? `Edit ${draft.label}` : "Create Move")}
        open={open}
        onSave={() => void handleSubmit(onSubmit)()}
        onCancel={onCancel}
        busy={loading}
        error={refusal}
      >
        <Stack spacing={2.5}>
          {notice}
          {moveCategories ? (
            <Controller
              name="moveCategoryId"
              control={control}
              rules={{ required: "Pick a move category." }}
              render={({ field }) => (
                <TextField
                  select
                  fullWidth
                  label={"Move category"}
                  value={field.value ?? ""}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  disabled={disabled}
                  error={!!errors.moveCategoryId}
                  helperText={
                    errors.moveCategoryId
                      ? errors.moveCategoryId.message
                      : "The move category this move joins."
                  }
                >
                  {moveCategories.map((category) => (
                    <MenuItem key={category.id} value={category.id}>
                      {category.label}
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
            error={touchedFields.label && !!errors.label}
            helperText={
              touchedFields.label && errors.label
                ? errors.label.message
                : undefined
            }
            inputProps={{
              defaultValue: "",
              ...register("label", {
                required: "This field is required.",
                validate: (value) => {
                  if (!draft && value) {
                    try {
                      const id = convertIdPart(value);
                      if (existingMoveIds?.includes(id)) {
                        return `You already have a move with id ${id}. Please try a different label.`;
                      }
                    } catch (e) {
                      return "Failed to parse a valid ID for your Move. Please use at least three letters or numbers in your label.";
                    }
                  }
                },
              }),
            }}
          />
          <Controller
            name="text"
            control={control}
            render={({ field }) => (
              <MarkdownEditor
                label={"Move text"}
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
              <MoveAutocomplete
                label={"Replaces move"}
                value={field.value}
                onChange={(ids) => field.onChange(ids ?? null)}
                onBlur={field.onBlur}
                disabled={disabled}
                helperText={"Replaces an existing move with this one."}
                showOriginalMoveName
                options={choices.moves}
              />
            )}
          />
          <MoveTypeInput control={control} />
          <MoveTypeFieldWrapper
            moveType={MoveType.ActionRoll}
            control={control}
          >
            <Controller
              name={"stats"}
              control={control}
              render={({ field }) => (
                <StatAutocomplete
                  label={"Stats"}
                  value={field.value ?? []}
                  onChange={(ids) => field.onChange(ids)}
                  onBlur={field.onBlur}
                  disabled={disabled}
                  options={choices.stats}
                />
              )}
            />
            <Controller
              name={"conditionMeters"}
              control={control}
              render={({ field }) => (
                <ConditionMeterAutocomplete
                  label={"Condition meters"}
                  value={field.value ?? []}
                  onChange={(ids) => field.onChange(ids)}
                  onBlur={field.onBlur}
                  disabled={disabled}
                  options={choices.conditionMeters}
                />
              )}
            />
            {choices.assetControls !== undefined ? (
              <Controller
                name={"assetControls"}
                control={control}
                render={({ field }) => (
                  <Autocomplete
                    multiple
                    options={Array.from(
                      new Set([
                        ...choices.assetControls!,
                        ...(field.value ?? []),
                      ]),
                    )}
                    getOptionLabel={(option) => option}
                    value={field.value ?? []}
                    onChange={(_evt, value) => field.onChange(value)}
                    onBlur={field.onBlur}
                    disabled={disabled}
                    renderInput={(params) => (
                      <TextField {...params} label={"Asset controls"} />
                    )}
                  />
                )}
              />
            ) : null}
          </MoveTypeFieldWrapper>
          <MoveTypeFieldWrapper
            moveType={MoveType.ProgressRoll}
            control={control}
          >
            <Controller
              name={"progressRollCategory"}
              control={control}
              render={({ field }) => (
                <ProgressTrackSelect
                  label={"Progress track category"}
                  value={field.value}
                  onChange={(category) => field.onChange(category)}
                  onBlur={field.onBlur}
                  disabled={disabled}
                  helperText={
                    "Progress track categories you would like to roll against"
                  }
                  options={choices.progressTrackCategories}
                />
              )}
            />
          </MoveTypeFieldWrapper>
          <MoveTypeFieldWrapper
            moveType={MoveType.SpecialTrack}
            control={control}
          >
            <Controller
              name={"specialTracks"}
              control={control}
              render={({ field }) => (
                <LegacyTrackAutocomplete
                  multiple
                  label={"Legacy tracks"}
                  value={field.value}
                  onChange={(ids) => field.onChange(ids ?? [])}
                  onBlur={field.onBlur}
                  disabled={disabled}
                  helperText={"Legacy tracks you would like to roll against"}
                  options={choices.specialTracks}
                />
              )}
            />
          </MoveTypeFieldWrapper>
        </Stack>
      </FormFrame>
    </form>
  );
}
