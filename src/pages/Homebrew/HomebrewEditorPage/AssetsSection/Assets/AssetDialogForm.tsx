import {
  Box,
  Button,
  DialogActions,
  DialogContent,
  Grid,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { DialogTitleWithCloseButton } from "components/shared/DialogTitleWithCloseButton";
import { MarkdownEditor } from "components/shared/RichTextEditor/MarkdownEditor";
import { convertIdPart } from "functions/dataswornIdEncoder";
import { useState } from "react";
import { Controller, SubmitHandler, useForm } from "react-hook-form";
import { Preview } from "../../Preview";
import { AssetCardPreview } from "./AssetCardPreview";
import { SectionHeading } from "components/shared/SectionHeading";
import { AssetAbilities } from "./AssetAbilities";
import { AssetOptions } from "./AssetOptions";
import { AssetControls } from "./AssetControls";
import type { AssetFormChoices, AssetFormDraft } from "./AssetFormTypes";

export interface AssetDialogFormProps {
  /** The asset being edited, or undefined to add a new one. */
  draft?: AssetFormDraft;
  /** The choices the form offers. */
  choices: AssetFormChoices;
  /** Resolves when the asset is stored, rejects with a refusal the form shows. */
  onSave: (draft: AssetFormDraft) => Promise<void>;
  onClose: () => void;
}

export function AssetDialogForm(props: AssetDialogFormProps) {
  const { draft, choices, onSave, onClose } = props;

  const [loading, setLoading] = useState(false);
  const [refusal, setRefusal] = useState<string>();

  const { register, handleSubmit, formState, control } = useForm<AssetFormDraft>({
    disabled: loading,
    defaultValues: draft ?? {},
  });

  const { errors, touchedFields, disabled } = formState;

  const onSubmit: SubmitHandler<AssetFormDraft> = async (values) => {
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
        {draft ? `Edit ${draft.label}` : "Create Asset"}
      </DialogTitleWithCloseButton>
      <Box
        component={"form"}
        onSubmit={handleSubmit(onSubmit)}
        sx={{
          flexGrow: 1,
          overflowY: "hidden",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <DialogContent
          sx={{ overflowY: "hidden", flexGrow: 1, display: "flex" }}
        >
          <Grid container spacing={1} sx={{ maxHeight: "100%" }}>
            <Grid
              item
              xs={12}
              md={8}
              sx={{
                overflowY: "auto",
                overflowX: "hidden",
                pr: 1,
                maxHeight: "100%",
              }}
            >
              <Stack spacing={2} sx={{ flexGrow: 1 }}>
                <SectionHeading
                  floating
                  label={"Base Asset Info"}
                  headingComponent={"h3"}
                />
                <TextField
                  disabled={disabled}
                  label={"Asset Label"}
                  fullWidth
                  error={touchedFields.label && !!errors.label}
                  required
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
                            if (choices.existingAssetIds.includes(id)) {
                              return `You already have an asset with id ${id}. Please try a different label.`;
                            }
                          } catch (e) {
                            return "Failed to parse a valid ID for your Asset. Please use at least three letters or numbers in your label.";
                          }
                        }
                      },
                    }),
                  }}
                />
                <Controller
                  name="requirement"
                  control={control}
                  render={({ field }) => (
                    <MarkdownEditor
                      label={"Asset Requirements"}
                      content={field.value ?? ""}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                    />
                  )}
                />
                {/* <Controller
                  name={"replacesId"}
                  control={control}
                  render={({ field }) => (
                    <AssetAutocomplete
                      label={"Replaces Asset"}
                      value={field.value}
                      onChange={(ids) => field.onChange(ids)}
                      onBlur={field.onBlur}
                      helperText={"Replaces an existing asset with this one"}
                    />
                  )}
                /> */}
                <AssetOptions
                  control={control}
                  register={register}
                  formState={formState}
                />
                <AssetAbilities
                  control={control}
                  register={register}
                  disabled={disabled}
                />
                <AssetControls
                  control={control}
                  register={register}
                  formState={formState}
                />
                {refusal && (
                  <Typography role="alert" color="error" variant="body2">
                    {refusal}
                  </Typography>
                )}
              </Stack>
            </Grid>
            <Grid
              item
              xs={12}
              md={4}
              sx={{
                overflowY: "auto",
                overflowX: "hidden",
                pr: 1,
                maxHeight: "100%",
              }}
            >
              <Preview>
                <AssetCardPreview control={control} />
              </Preview>
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button type={"reset"} color={"inherit"} onClick={onClose}>
            Cancel
          </Button>
          <Button type={"submit"} variant={"contained"} onClick={() => {}}>
            Save
          </Button>
        </DialogActions>
      </Box>
    </>
  );
}
