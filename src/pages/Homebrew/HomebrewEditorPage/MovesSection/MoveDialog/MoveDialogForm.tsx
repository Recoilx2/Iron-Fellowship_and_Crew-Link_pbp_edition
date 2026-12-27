import {
  Button,
  DialogActions,
  DialogContent,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { DialogTitleWithCloseButton } from "components/shared/DialogTitleWithCloseButton";
import { MarkdownEditor } from "components/shared/RichTextEditor/MarkdownEditor";
import { convertIdPart } from "functions/dataswornIdEncoder";
import { useState } from "react";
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

export function MoveDialogForm(props: MoveDialogFormProps) {
  const { draft, choices, existingMoveIds, onSave, onCancel } = props;

  const [loading, setLoading] = useState(false);
  const [refusal, setRefusal] = useState<string>();

  const {
    register,
    handleSubmit,
    formState: { errors, touchedFields, disabled },
    control,
  } = useForm<MoveFormDraft>({
    disabled: loading,
    defaultValues: draft ?? {},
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
    <>
      <DialogTitleWithCloseButton onClose={onCancel}>
        {draft ? `Edit ${draft.label}` : "Create Move"}
      </DialogTitleWithCloseButton>
      <form onSubmit={handleSubmit(onSubmit)}>
        <DialogContent>
          <Stack spacing={2}>
            <TextField
              disabled={disabled}
              label={"Category Label"}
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
                  label={"Move Text"}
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
                  label={"Replaces Move"}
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
                    value={field.value ?? []}
                    onChange={(ids) => field.onChange(ids)}
                    onBlur={field.onBlur}
                    disabled={disabled}
                    options={choices.conditionMeters}
                  />
                )}
              />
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
                    value={field.value}
                    onChange={(category) => field.onChange(category)}
                    onBlur={field.onBlur}
                    disabled={disabled}
                    helperText={
                      "Progress Track Categories you would like to roll against"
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
                    value={field.value}
                    onChange={(ids) => field.onChange(ids ?? [])}
                    onBlur={field.onBlur}
                    disabled={disabled}
                    helperText={"Legacy Tracks you would like to roll against"}
                    options={choices.specialTracks}
                  />
                )}
              />
            </MoveTypeFieldWrapper>
            {refusal && (
              <Typography role="alert" color="error" variant="body2">
                {refusal}
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button type={"reset"} color={"inherit"} onClick={onCancel}>
            Cancel
          </Button>
          <Button type={"submit"} variant={"contained"} disabled={loading}>
            Save
          </Button>
        </DialogActions>
      </form>
    </>
  );
}
