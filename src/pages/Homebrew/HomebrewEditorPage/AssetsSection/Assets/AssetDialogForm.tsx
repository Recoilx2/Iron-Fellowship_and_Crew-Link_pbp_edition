import { MenuItem, Stack, TextField } from "@mui/material";
import { FormFrame } from "components/shared/FormFrame";
import { MarkdownEditor } from "components/shared/RichTextEditor/MarkdownEditor";
import { convertIdPart } from "functions/dataswornIdEncoder";
import { useState, type ReactNode } from "react";
import { Controller, SubmitHandler, useForm } from "react-hook-form";
import { AssetAbilities } from "./AssetAbilities";
import { AssetOptions } from "./AssetOptions";
import { AssetControls } from "./AssetControls";
import type { AssetFormChoices, AssetFormDraft } from "./AssetFormTypes";

export interface AssetDialogFormProps {
  /** Whether the shared form frame is open. Defaults to open. */
  open?: boolean;
  /** The frame's title; defaults to "Edit <label>" or "Create Asset". */
  title?: string;
  /** Shown first in the form, above every field (a ruleset's usage notice). */
  notice?: ReactNode;
  /** The asset being edited, or undefined to add a new one. */
  draft?: AssetFormDraft;
  /** The choices the form offers. */
  choices: AssetFormChoices;
  /** Resolves when the asset is stored, rejects with a refusal the form shows. */
  onSave: (draft: AssetFormDraft) => Promise<void>;
  onClose: () => void;
}

/**
 * The storage-free asset form (#718, restyled #739 like the move form
 * #737 and the oracle table form #738): a ruleset creator and the
 * homebrew editor fill in the same fields, inside the shared form
 * frame (#757) -- a centred dialog on desktop, full screen on a phone,
 * with Cancel and Save in a bar that stays in view. Fields sit 20 px
 * apart with sentence-case labels. When the host gives asset
 * collections, adding shows a collection picker (editing never moves
 * an asset between collections). A refusal shows above the bar in its
 * own words, and the form stays open with what was typed.
 */
export function AssetDialogForm(props: AssetDialogFormProps) {
  const { open = true, title, notice, draft, choices, onSave, onClose } = props;

  const [loading, setLoading] = useState(false);
  const [refusal, setRefusal] = useState<string>();

  const adding = !draft;
  const collections =
    adding && choices.collections && choices.collections.length > 0
      ? choices.collections
      : undefined;

  const { register, handleSubmit, formState, control } = useForm<AssetFormDraft>({
    disabled: loading,
    defaultValues: draft ?? {
      abilities: [],
      options: [],
      controls: [],
      assetCollectionId: choices.collections?.[0]?.id,
    },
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
    <form onSubmit={handleSubmit(onSubmit)}>
      <FormFrame
        title={title ?? (draft ? `Edit ${draft.label}` : "Create Asset")}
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
              name="assetCollectionId"
              control={control}
              rules={{ required: "Pick an asset collection." }}
              render={({ field }) => (
                <TextField
                  select
                  fullWidth
                  label={"Asset collection"}
                  value={field.value ?? ""}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  disabled={disabled}
                  error={!!errors.assetCollectionId}
                  helperText={
                    errors.assetCollectionId
                      ? errors.assetCollectionId.message
                      : "The asset collection this asset joins."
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
                label={"Requirements"}
                content={field.value ?? ""}
                onChange={field.onChange}
                onBlur={field.onBlur}
              />
            )}
          />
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
        </Stack>
      </FormFrame>
    </form>
  );
}
