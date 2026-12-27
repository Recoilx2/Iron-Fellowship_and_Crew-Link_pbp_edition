import { Datasworn } from "@datasworn-community/core";
import {
  HomebrewAssetAbility,
  HomebrewAssetControl,
  HomebrewAssetOption,
} from "api-calls/homebrew/assets/assets/_homebrewAssets.type";

/**
 * The fields the asset form shows, independent of where the asset is stored.
 * `undefined` as the draft means "add a new asset".
 */
export interface AssetFormDraft {
  label: string;
  requirement?: string;
  replacesId?: string;
  abilities: HomebrewAssetAbility[];
  options: HomebrewAssetOption[];
  controls: HomebrewAssetControl[];
}

/**
 * The choices the form offers, independent of where they come from.
 * Each is an empty list where the host has none.
 */
export interface AssetFormChoices {
  /** Ids of assets that already exist, for the duplicate-label check. */
  existingAssetIds: string[];
  /** Assets the "replaces" picker offers, keyed by asset id. */
  assets: Record<string, Datasworn.Asset>;
}
