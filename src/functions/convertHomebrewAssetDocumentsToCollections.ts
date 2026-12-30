import { Datasworn } from "@datasworn-community/core";
import {
  HomebrewAssetControl,
  HomebrewAssetDocument,
  HomebrewAssetOption,
} from "api-calls/homebrew/assets/assets/_homebrewAssets.type";
import { HomebrewAssetCollectionDocument } from "api-calls/homebrew/assets/collections/_homebrewAssetCollection.type";
import { convertIdPart } from "./dataswornIdEncoder";
import { DEFAULT_SOURCE } from "./defaultSource";

export function convertHomebrewAssetDocumentsToCollections(
  homebrewId: string,
  storedCollections: Record<string, HomebrewAssetCollectionDocument>,
  storedAssets: Record<string, HomebrewAssetDocument>
): Record<string, Datasworn.AssetCollection> {
  const collections: Record<string, Datasworn.AssetCollection> = {};

  Object.keys(storedCollections)
    .sort((c1, c2) =>
      storedCollections[c1].label.localeCompare(storedCollections[c2].label)
    )
    .forEach((collectionId) => {
      const storedCollection = storedCollections[collectionId];
      collections[collectionId] = {
        _id: `asset_collection:${homebrewId}/${collectionId}`,
        type: "asset_collection",
        name: storedCollection.label,
        replaces: storedCollection.replacesId
          ? [storedCollection.replacesId]
          : undefined,
        enhances: storedCollection.enhancesId
          ? [storedCollection.enhancesId]
          : undefined,
        description: storedCollection.description,
        _source: DEFAULT_SOURCE,
        contents: {},
        collections: {},
      };
    });

  Object.keys(storedAssets)
    .sort((a1, a2) =>
      storedAssets[a1].label.localeCompare(storedAssets[a2].label)
    )
    .forEach((assetId) => {
      const asset = storedAssets[assetId];
      const convertedAsset = convertAssetDocument(
        homebrewId,
        assetId,
        asset,
        collections[asset.categoryKey].name
      );

      const assetCollection = collections[asset.categoryKey];

      if (!assetCollection.contents) {
        assetCollection.contents = { [assetId]: convertedAsset };
      } else {
        assetCollection.contents[assetId] = convertedAsset;
      }
    });

  return collections;
}

/** The choice records a select's options become (#1298). */
export function buildAssetSelectChoices(
  choices: string[] | undefined,
): Record<string, Datasworn.SelectEnhancementFieldChoice> {
  const records: Record<string, Datasworn.SelectEnhancementFieldChoice> = {};
  (choices ?? []).forEach((choice) => {
    records[choice] = {
      label: choice,
      choice_type: "choice",
    };
  });
  return records;
}

/**
 * The Datasworn option field a stored option becomes (#1298). A
 * select's value is null when no choice is selected -- the Datasworn
 * default, and what the ruleset hand editor's tests require -- never
 * the empty-string value this converter once wrote.
 */
export function buildAssetOptionField(
  option: HomebrewAssetOption,
): Datasworn.AssetOptionField {
  if (option.type === "text") {
    return {
      label: option.label,
      field_type: "text",
      value: "",
    };
  }
  return {
    label: option.label,
    field_type: "select_enhancement",
    value: null,
    choices: buildAssetSelectChoices(option.options),
  };
}

/**
 * The Datasworn control field a stored control becomes (#1298). A
 * select's value is null when no choice is selected, as in
 * `buildAssetOptionField` above, never the empty string.
 */
export function buildAssetControlField(
  control: HomebrewAssetControl,
): Datasworn.AssetControlField {
  if (control.type === "checkbox") {
    return {
      field_type: "checkbox",
      label: control.label,
      value: false,
      is_impact: false,
      disables_asset: false,
    };
  }
  if (control.type === "select") {
    return {
      label: control.label,
      field_type: "select_enhancement",
      value: null,
      choices: buildAssetSelectChoices(control.options),
    };
  }
  return {
    label: control.label,
    field_type: "condition_meter",
    value: control.max,
    max: control.max,
    min: control.min,
    rollable: true,
    controls: {},
  };
}

function convertAssetDocument(
  homebrewId: string,
  assetId: string,
  asset: HomebrewAssetDocument,
  categoryLabel: string
): Datasworn.Asset {
  const dataswornAbilities: Datasworn.AssetAbility[] = asset.abilities?.map(
    (ability, index) => ({
      _id: index + "",
      text: ability.text,
      name: ability.name,
      enabled: ability.defaultEnabled ?? false,
    })
  );

  const dataswornOptions: Record<string, Datasworn.AssetOptionField> = {};
  asset.options?.forEach((option) => {
    dataswornOptions[convertIdPart(option.label)] =
      buildAssetOptionField(option);
  });

  const dataswornControls: Record<string, Datasworn.AssetControlField> = {};
  asset.controls?.forEach((control) => {
    dataswornControls[convertIdPart(control.label)] =
      buildAssetControlField(control);
  });

  return {
    _id: `asset:${homebrewId}/${asset.categoryKey}/${assetId}`,
    type: "asset",
    name: asset.label,
    count_as_impact: false,
    shared: false,
    _source: DEFAULT_SOURCE,

    requirement: asset.requirement,
    category: categoryLabel,
    abilities: dataswornAbilities,
    options: dataswornOptions,
    controls: dataswornControls,
  };
}
