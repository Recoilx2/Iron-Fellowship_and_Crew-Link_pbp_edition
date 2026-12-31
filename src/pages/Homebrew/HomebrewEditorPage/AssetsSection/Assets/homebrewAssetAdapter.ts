import { Datasworn } from "@datasworn-community/core";
import { DocumentUpdate } from "api-calls/helpers.type";
import {
  HomebrewAssetControl,
  HomebrewAssetDocument,
} from "api-calls/homebrew/assets/assets/_homebrewAssets.type";
import type { AssetFormChoices, AssetFormDraft } from "./AssetFormTypes";

/** The slices of the stores the choices are built from. */
export interface HomebrewAssetChoicesSource {
  assetMaps: {
    assetMap: Record<string, Datasworn.Asset>;
  };
  /** The expansion's own assets, for the duplicate-label check. */
  assets: Record<string, HomebrewAssetDocument>;
}

/** Turn a stored homebrew asset into the draft the form edits. */
export function homebrewAssetToDraft(
  asset: HomebrewAssetDocument,
): AssetFormDraft {
  return {
    label: asset.label,
    requirement: asset.requirement,
    // Homebrew asset records carry no replaces field today, so the draft's
    // replacesId stays undefined; the ruleset adapter fills it later.
    abilities: asset.abilities,
    options: asset.options ?? [],
    controls: asset.controls ?? [],
  };
}

/** Turn a saved draft back into the stored record, exactly as today's form saves it. */
export function draftToHomebrewAsset(
  draft: AssetFormDraft,
  homebrewId: string,
  categoryId: string,
): HomebrewAssetDocument {
  const asset: HomebrewAssetDocument = {
    collectionId: homebrewId,
    categoryKey: categoryId,
    label: draft.label,
    abilities: draft.abilities,
  };

  if (draft.requirement) {
    asset.requirement = draft.requirement;
  }
  if (draft.options) {
    asset.options = draft.options;
  }
  if (draft.controls) {
    const controls: HomebrewAssetControl[] = [];

    draft.controls.forEach((control) => {
      if (control.type === "checkbox") {
        controls.push({
          type: control.type,
          label: control.label,
        });
      } else if (control.type === "select") {
        controls.push({
          type: control.type,
          label: control.label,
          options: control.options ?? [],
        });
      } else if (control.type === "conditionMeter") {
        controls.push({
          type: control.type,
          label: control.label,
          min: control.min ?? 0,
          max: control.max ?? 5,
        });
      }
    });
    asset.controls = controls;
  }

  return asset;
}

/** Build the choices the form offers from the loaded rules and the expansion. */
export function buildHomebrewAssetChoices(
  source: HomebrewAssetChoicesSource,
): AssetFormChoices {
  return {
    existingAssetIds: Object.keys(source.assets),
    assets: source.assetMaps.assetMap,
  };
}

export interface HomebrewAssetSaveOptions {
  createAsset: (asset: HomebrewAssetDocument) => Promise<void>;
  updateAsset: (
    assetId: string,
    asset: DocumentUpdate<HomebrewAssetDocument>,
  ) => Promise<void>;
  homebrewId: string;
  categoryId: string;
  existingAssetId?: string;
}

/**
 * The save callback the form calls. Resolves when the asset is stored, rejects
 * with the refusal the form shows. Creates or updates exactly as today's form does.
 */
export function makeHomebrewAssetSaveCallback(
  options: HomebrewAssetSaveOptions,
): (draft: AssetFormDraft) => Promise<void> {
  return async (draft: AssetFormDraft) => {
    const asset = draftToHomebrewAsset(
      draft,
      options.homebrewId,
      options.categoryId,
    );
    if (options.existingAssetId) {
      await options.updateAsset(options.existingAssetId, asset);
    } else {
      await options.createAsset(asset);
    }
  };
}
