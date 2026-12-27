import { describe, expect, it, vi } from "vitest";
import { Datasworn } from "@datasworn-community/core";
import { HomebrewAssetDocument } from "api-calls/homebrew/assets/assets/_homebrewAssets.type";
import {
  buildHomebrewAssetChoices,
  draftToHomebrewAsset,
  homebrewAssetToDraft,
  makeHomebrewAssetSaveCallback,
} from "../homebrewAssetAdapter";
import type { AssetFormDraft } from "../AssetFormTypes";

const HOMEBREW_ID = "collection-1";
const CATEGORY_ID = "cat-1";

const fullAsset: HomebrewAssetDocument = {
  collectionId: HOMEBREW_ID,
  categoryKey: CATEGORY_ID,
  label: "Full Asset",
  requirement: "Some requirement",
  abilities: [{ name: "Ability One", text: "Do a thing", defaultEnabled: true }],
  options: [
    { type: "text", label: "Text Option" },
    { type: "select", label: "Select Option", options: ["A", "B"] },
  ],
  controls: [
    { type: "checkbox", label: "Check Control" },
    { type: "select", label: "Select Control", options: ["X", "Y"] },
    { type: "conditionMeter", label: "Meter Control", min: 1, max: 4 },
  ],
};

describe("homebrewAssetToDraft", () => {
  it("converts a stored asset with every field to the draft the form edits", () => {
    const draft = homebrewAssetToDraft(fullAsset);
    expect(draft).toEqual({
      label: "Full Asset",
      requirement: "Some requirement",
      abilities: [
        { name: "Ability One", text: "Do a thing", defaultEnabled: true },
      ],
      options: [
        { type: "text", label: "Text Option" },
        { type: "select", label: "Select Option", options: ["A", "B"] },
      ],
      controls: [
        { type: "checkbox", label: "Check Control" },
        { type: "select", label: "Select Control", options: ["X", "Y"] },
        { type: "conditionMeter", label: "Meter Control", min: 1, max: 4 },
      ],
    });
  });

  it("defaults empty arrays where the stored asset has none", () => {
    const bare: HomebrewAssetDocument = {
      collectionId: HOMEBREW_ID,
      categoryKey: CATEGORY_ID,
      label: "Bare Asset",
      abilities: [],
    };
    const draft = homebrewAssetToDraft(bare);
    expect(draft).toEqual({
      label: "Bare Asset",
      requirement: undefined,
      abilities: [],
      options: [],
      controls: [],
    });
  });
});

describe("draftToHomebrewAsset", () => {
  it("turns a saved draft into the same record today's form saves", () => {
    const draft: AssetFormDraft = {
      label: "Full Asset",
      requirement: "Some requirement",
      abilities: [
        { name: "Ability One", text: "Do a thing", defaultEnabled: true },
      ],
      options: [
        { type: "text", label: "Text Option" },
        { type: "select", label: "Select Option", options: ["A", "B"] },
      ],
      controls: [
        { type: "checkbox", label: "Check Control" },
        { type: "select", label: "Select Control", options: ["X", "Y"] },
        { type: "conditionMeter", label: "Meter Control", min: 1, max: 4 },
      ],
    };
    const asset = draftToHomebrewAsset(draft, HOMEBREW_ID, CATEGORY_ID);
    expect(asset).toEqual(fullAsset);
  });

  it("keeps today's record for a draft with only a label and empty lists", () => {
    const draft: AssetFormDraft = {
      label: "New Asset",
      abilities: [],
      options: [],
      controls: [],
    };
    const asset = draftToHomebrewAsset(draft, HOMEBREW_ID, CATEGORY_ID);
    expect(asset).toEqual({
      collectionId: HOMEBREW_ID,
      categoryKey: CATEGORY_ID,
      label: "New Asset",
      abilities: [],
      options: [],
      controls: [],
    });
  });

  it("omits the requirement when the draft has none", () => {
    const draft: AssetFormDraft = {
      label: "New Asset",
      abilities: [],
      options: [],
      controls: [],
    };
    const asset = draftToHomebrewAsset(draft, HOMEBREW_ID, CATEGORY_ID);
    expect("requirement" in asset).toBe(false);
  });

  it("normalises controls exactly as today's form does", () => {
    const draft: AssetFormDraft = {
      label: "New Asset",
      abilities: [],
      options: [],
      controls: [
        { type: "checkbox", label: "Check Control" },
        { type: "select", label: "Select Control", options: ["X", "Y"] },
        { type: "conditionMeter", label: "Meter Control", min: 1, max: 4 },
      ],
    };
    const asset = draftToHomebrewAsset(draft, HOMEBREW_ID, CATEGORY_ID);
    expect(asset.controls).toEqual([
      { type: "checkbox", label: "Check Control" },
      { type: "select", label: "Select Control", options: ["X", "Y"] },
      { type: "conditionMeter", label: "Meter Control", min: 1, max: 4 },
    ]);
  });
});

describe("makeHomebrewAssetSaveCallback", () => {
  it("calls createAsset with the same record as today's form for a new asset", async () => {
    const createAsset = vi.fn(async () => {});
    const updateAsset = vi.fn(async () => {});
    const save = makeHomebrewAssetSaveCallback({
      createAsset,
      updateAsset,
      homebrewId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
    });
    const draft: AssetFormDraft = {
      label: "Full Asset",
      requirement: "Some requirement",
      abilities: [
        { name: "Ability One", text: "Do a thing", defaultEnabled: true },
      ],
      options: [
        { type: "text", label: "Text Option" },
        { type: "select", label: "Select Option", options: ["A", "B"] },
      ],
      controls: [
        { type: "checkbox", label: "Check Control" },
        { type: "select", label: "Select Control", options: ["X", "Y"] },
        { type: "conditionMeter", label: "Meter Control", min: 1, max: 4 },
      ],
    };
    await save(draft);
    expect(createAsset).toHaveBeenCalledWith(fullAsset);
    expect(updateAsset).not.toHaveBeenCalled();
  });

  it("calls updateAsset with the same record as today's form for an existing asset", async () => {
    const createAsset = vi.fn(async () => {});
    const updateAsset = vi.fn(async () => {});
    const save = makeHomebrewAssetSaveCallback({
      createAsset,
      updateAsset,
      homebrewId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
      existingAssetId: "asset-1",
    });
    const draft: AssetFormDraft = {
      label: "Bare Asset",
      abilities: [],
      options: [],
      controls: [],
    };
    await save(draft);
    expect(updateAsset).toHaveBeenCalledWith("asset-1", {
      collectionId: HOMEBREW_ID,
      categoryKey: CATEGORY_ID,
      label: "Bare Asset",
      abilities: [],
      options: [],
      controls: [],
    });
    expect(createAsset).not.toHaveBeenCalled();
  });

  it("propagates a rejection from the store action", async () => {
    const createAsset = vi.fn(async () => {
      throw new Error("Permission denied");
    });
    const updateAsset = vi.fn(async () => {});
    const save = makeHomebrewAssetSaveCallback({
      createAsset,
      updateAsset,
      homebrewId: HOMEBREW_ID,
      categoryId: CATEGORY_ID,
    });
    await expect(
      save({ label: "X", abilities: [], options: [], controls: [] }),
    ).rejects.toThrow("Permission denied");
  });
});

describe("buildHomebrewAssetChoices", () => {
  it("builds the choices from the loaded rules and the expansion's assets", () => {
    const rulesetAsset = {
      _id: "asset:classic/sword",
      name: "Sword",
      type: "asset",
    } as unknown as Datasworn.Asset;
    const choices = buildHomebrewAssetChoices({
      assetMaps: { assetMap: { "asset:classic/sword": rulesetAsset } },
      assets: { "asset-1": fullAsset },
    });
    expect(choices.existingAssetIds).toEqual(["asset-1"]);
    expect(choices.assets).toEqual({ "asset:classic/sword": rulesetAsset });
  });

  it("offers empty lists where the host has none", () => {
    const choices = buildHomebrewAssetChoices({
      assetMaps: { assetMap: {} },
      assets: {},
    });
    expect(choices.existingAssetIds).toEqual([]);
    expect(choices.assets).toEqual({});
  });
});
